"""End-to-end integration test covering Mic Upload -> STT -> Stream -> LLM -> Search -> TTS -> SQLite."""

import base64
import json
from fastapi.testclient import TestClient

from app.db.repository import ConversationRepository
from app.main import create_app
from app.providers.base import LLMGenerationResult, TranscriptionResult
from app.providers.factory import ProviderBundle
from app.services.orchestrator import TurnOrchestrator
from tests.conftest import FakeSearchProvider, FakeSTTProvider, FakeTTSProvider


class E2ELLMProvider:
    name = "e2e_llm"

    async def generate_reply(
        self,
        user_message: str,
        history: list[dict[str, str]],
        preferred_language: str = "auto",
        detected_input_language: str | None = None,
        search_provider=None,
        is_language_switch_only: bool = False,
    ) -> LLMGenerationResult:
        if "weather" in user_message.lower() and search_provider is not None:
            sources = await search_provider.search("Pune weather", max_results=2)
            return LLMGenerationResult(
                reply_text="According to live web search, Pune is sunny at 28°C.",
                response_language="mr" if preferred_language == "mr" else "en",
                knowledge_basis="web_search",
                used_web_search=True,
                search_status="success",
                search_query="Pune weather",
                sources=sources,
            )
        lang = preferred_language if preferred_language in ("en", "hi", "mr") else "en"
        return LLMGenerationResult(
            reply_text=f"Carry light cotton clothes (context_turns={len(history)}).",
            response_language=lang,
            knowledge_basis="model_knowledge",
            used_web_search=False,
            search_status="not_needed",
            sources=[],
        )


def test_complete_voice_to_audio_and_persistence_workflow(test_settings) -> None:
    app = create_app(test_settings)
    stt = FakeSTTProvider(
        TranscriptionResult(
            text="What is the weather in Pune today?",
            detected_language="en",
            confidence=0.96,
            is_clear=True,
        )
    )
    bundle = ProviderBundle(
        stt=stt,
        llm=E2ELLMProvider(),
        tts=FakeTTSProvider(),
        search=FakeSearchProvider(),
    )
    app.state.providers = bundle
    repo = ConversationRepository(test_settings.sqlite_db_path)
    app.state.orchestrator = TurnOrchestrator(
        settings=test_settings,
        repo=repo,
        stt=bundle.stt,
        llm=bundle.llm,
        tts=bundle.tts,
        search=bundle.search,
    )

    with TestClient(app) as client:
        # 1. Microphone audio -> Speech recognition
        stt_resp = client.post(
            "/api/voice/transcribe",
            files={"audio": ("mic.webm", b"x" * 500, "audio/webm")},
            data={"preferred_language": "auto", "request_id": "e2e-stt-1"},
        )
        assert stt_resp.status_code == 200
        stt_data = stt_resp.json()
        assert stt_data["is_clear"] is True

        # 2. Streamed Conversation -> LLM -> Web Search -> Answer -> TTS Audio -> SQLite
        with client.stream(
            "POST",
            "/api/chat/stream",
            json={
                "message": stt_data["transcript"],
                "preferred_language": "auto",
                "detected_input_language": stt_data["detected_language"],
                "include_audio": True,
            },
        ) as stream_resp:
            assert stream_resp.status_code == 200
            raw = "".join(stream_resp.iter_text())

        done_json = [
            line[5:].strip()
            for line in raw.splitlines()
            if line.startswith("data:") and '"conversation_id"' in line
        ][-1]
        turn1 = json.loads(done_json)
        conv_id = turn1["conversation_id"]
        assert turn1["used_web_search"] is True
        assert turn1["knowledge_basis"] == "web_search"
        assert len(turn1["sources"]) == 1
        assert base64.b64decode(turn1["audio_base64"]) == b"FAKE_MP3_BYTES"

        # 3. Context-aware follow-up turn in same conversation
        turn2 = client.post(
            "/api/chat/turn",
            json={
                "message": "What should I wear?",
                "conversation_id": conv_id,
                "preferred_language": "auto",
                "include_audio": True,
            },
        ).json()
        assert "context_turns=2" in turn2["reply_text"]

        # 4. Verify SQLite persistence and cleanup/reset
        saved = client.get(f"/api/conversations/{conv_id}").json()
        assert len(saved["messages"]) == 4
        assert saved["messages"][1]["knowledge_basis"] == "web_search"
        assert len(saved["messages"][1]["sources"]) == 1

        assert client.delete(f"/api/conversations/{conv_id}").status_code == 200
