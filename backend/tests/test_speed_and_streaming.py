"""Tests for smart query routing, incremental sentence TTS streaming, and perf telemetry."""

import base64
from fastapi.testclient import TestClient

from app.db.repository import ConversationRepository
from app.main import create_app
from app.providers.base import LLMGenerationResult, TTSResult
from app.providers.factory import ProviderBundle
from app.services.orchestrator import TurnOrchestrator
from app.services.prompts import classify_query_intent
from tests.conftest import FakeSearchProvider, FakeSTTProvider


class MultiSentenceStreamingLLM:
    name = "fake_stream_llm"

    async def generate_reply(self, user_message: str, **kwargs) -> LLMGenerationResult:
        return LLMGenerationResult(
            reply_text="First sentence finishes quickly. Second sentence follows right behind.",
            response_language="en",
            knowledge_basis="model_knowledge",
        )

    async def generate_reply_stream(self, user_message: str, **kwargs):
        yield {"type": "delta", "text": "First sentence finishes quickly. "}
        yield {"type": "delta", "text": "Second sentence follows right behind."}
        yield {
            "type": "result",
            "search_ms": 0.0,
            "llm_ttft_ms": 42.0,
            "llm_total_ms": 85.0,
            "result": LLMGenerationResult(
                reply_text="First sentence finishes quickly. Second sentence follows right behind.",
                response_language="en",
                knowledge_basis="model_knowledge",
            ),
        }


class CountingChunkTTS:
    name = "counting_chunk_tts"

    def __init__(self) -> None:
        self.calls: list[str] = []

    async def synthesize(self, text: str, language: str = "en"):
        self.calls.append(text)
        return TTSResult(
            audio_bytes=f"AUDIO:{len(self.calls)}|".encode("utf-8"),
            mime_type="audio/mpeg",
            voice_used="en-IN-NeerjaNeural",
        )


def test_query_intent_classifier_routes_appropriately() -> None:
    assert classify_query_intent("Hello there") == "direct"
    assert classify_query_intent("Hello there, how are you?") == "direct"
    assert classify_query_intent("Explain photosynthesis in two sentences") == "knowledge"
    assert classify_query_intent("What happened in AI news today?") == "current_research"
    assert classify_query_intent("Explain Python loops", research_mode=True) == "current_research"


def test_stream_turn_emits_incremental_audio_and_perf_metrics(test_settings) -> None:
    tts = CountingChunkTTS()
    app = create_app(test_settings)
    bundle = ProviderBundle(
        stt=FakeSTTProvider(),
        llm=MultiSentenceStreamingLLM(),
        tts=tts,
        search=FakeSearchProvider(),
    )
    app.state.providers = bundle
    app.state.orchestrator = TurnOrchestrator(
        settings=test_settings,
        repo=ConversationRepository(test_settings.sqlite_db_path),
        stt=bundle.stt,
        llm=bundle.llm,
        tts=bundle.tts,
        search=bundle.search,
    )

    with TestClient(app) as client:
        with client.stream(
            "POST",
            "/api/chat/stream",
            json={
                "message": "Tell me two facts about space",
                "preferred_language": "en",
                "include_audio": True,
                "answer_mode": "quick",
            },
        ) as resp:
            assert resp.status_code == 200
            raw = resp.read().decode("utf-8")

        assert "event: delta" in raw
        assert "event: text_done" in raw
        assert "event: audio" in raw
        assert "event: done" in raw
        assert len(tts.calls) == 1

        # Extract final done payload and verify combined audio + perf telemetry
        done_marker = "event: done\ndata: "
        idx = raw.rfind(done_marker)
        assert idx != -1
        import json

        done_payload = json.loads(raw[idx + len(done_marker) :].strip().splitlines()[0])
        assert done_payload["metrics"]["route"] == "knowledge"
        assert done_payload["metrics"]["llm_ttft_ms"] == 42.0
        assert done_payload["metrics"]["total_ms"] > 0
        decoded = base64.b64decode(done_payload["audio_base64"]).decode("utf-8")
        assert "AUDIO:1|" in decoded
