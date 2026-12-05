"""Tests for multilingual speech recognition, duplicate prevention, and transcribe -> chat flow."""

import asyncio
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.repository import ConversationRepository
from app.main import create_app
from app.models.schemas import WordConfidence
from app.providers.base import ProviderError, TranscriptionResult
from app.providers.factory import ProviderBundle
from app.services.orchestrator import TurnOrchestrator
from tests.conftest import FakeLLMProvider, FakeSearchProvider, FakeTTSProvider


class CountingSTTProvider:
    name = "counting_stt"

    def __init__(self, result: TranscriptionResult) -> None:
        self.result = result
        self.calls = 0

    async def transcribe(
        self,
        audio_bytes: bytes,
        filename: str,
        content_type: str,
        language_hint: str = "auto",
    ) -> TranscriptionResult:
        self.calls += 1
        return self.result


class ErrorSTTProvider:
    name = "error_stt"

    async def transcribe(self, *args, **kwargs) -> TranscriptionResult:
        raise ProviderError("STT service unreachable")


class SlowSTTProvider:
    name = "slow_stt"

    async def transcribe(self, *args, **kwargs) -> TranscriptionResult:
        await asyncio.sleep(0.3)
        return TranscriptionResult(text="hi", detected_language="en", is_clear=True)


def _client_with_stt(settings: Settings, stt_provider):
    app = create_app(settings)
    bundle = ProviderBundle(
        stt=stt_provider,
        llm=FakeLLMProvider(),
        tts=FakeTTSProvider(),
        search=FakeSearchProvider(),
    )
    app.state.providers = bundle
    repo = ConversationRepository(settings.sqlite_db_path)
    app.state.orchestrator = TurnOrchestrator(
        settings=settings,
        repo=repo,
        stt=stt_provider,
        llm=bundle.llm,
        tts=bundle.tts,
        search=bundle.search,
    )
    return TestClient(app)


def test_transcribe_to_conversation_flow_marathi_and_dedup(test_settings) -> None:
    stt = CountingSTTProvider(
        TranscriptionResult(
            text="पुण्यात उद्या पाऊस पडेल का?",
            detected_language="mr",
            confidence=0.94,
            is_clear=True,
        )
    )
    with _client_with_stt(test_settings, stt) as client:
        # 1. Upload audio -> /api/voice/transcribe
        r1 = client.post(
            "/api/voice/transcribe",
            files={"audio": ("mr.webm", b"x" * 500, "audio/webm")},
            data={"preferred_language": "mr", "request_id": "req-mr-1"},
        )
        assert r1.status_code == 200
        body = r1.json()
        assert body["is_clear"] is True
        assert body["detected_language"] == "mr"
        assert "पुण्यात" in body["transcript"]

        # 2. Duplicate request_id must NOT invoke STT provider a second time
        r_dup = client.post(
            "/api/voice/transcribe",
            files={"audio": ("mr.webm", b"x" * 500, "audio/webm")},
            data={"preferred_language": "mr", "request_id": "req-mr-1"},
        )
        assert r_dup.status_code == 200
        assert r_dup.json() == body
        assert stt.calls == 1

        # 3. Follow through to /api/chat/turn with transcript & detected language
        chat = client.post(
            "/api/chat/turn",
            json={
                "message": body["transcript"],
                "preferred_language": "mr",
                "detected_input_language": body["detected_language"],
                "include_audio": True,
                "request_id": "chat-mr-1",
            },
        )
        assert chat.status_code == 200
        chat_data = chat.json()
        assert chat_data["response_language"] == "mr"
        assert chat_data["audio_base64"] is not None


def test_transcribe_empty_or_short_audio_returns_clarification(test_settings) -> None:
    stt = CountingSTTProvider(
        TranscriptionResult(
            text="",
            detected_language="hi",
            confidence=0.05,
            is_clear=False,
            reason="empty_transcript",
        )
    )
    with _client_with_stt(test_settings, stt) as client:
        short = client.post(
            "/api/voice/transcribe",
            files={"audio": ("short.webm", b"x" * 10, "audio/webm")},
            data={"preferred_language": "hi"},
        )
        assert short.status_code == 200
        assert short.json()["is_clear"] is False
        assert short.json()["reason"] == "audio_too_short"
        assert "आवाज़" in short.json()["clarification_message"]

        empty = client.post(
            "/api/voice/transcribe",
            files={"audio": ("empty.webm", b"x" * 400, "audio/webm")},
            data={"preferred_language": "auto"},
        )
        assert empty.status_code == 200
        assert empty.json()["is_clear"] is False
        assert empty.json()["reason"] == "empty_transcript"


def test_transcribe_error_and_timeout_responses(tmp_path) -> None:
    err_settings = Settings(
        sqlite_db_path=str(tmp_path / "stt_err.db"),
        gemini_api_key="test",
        groq_api_key="test",
        min_audio_bytes=50,
        provider_timeout_seconds=0.05,
    )
    with _client_with_stt(err_settings, ErrorSTTProvider()) as client:
        resp = client.post(
            "/api/voice/transcribe",
            files={"audio": ("err.webm", b"x" * 200, "audio/webm")},
        )
        assert resp.status_code == 502

    with _client_with_stt(err_settings, SlowSTTProvider()) as client:
        resp = client.post(
            "/api/voice/transcribe",
            files={"audio": ("slow.webm", b"x" * 200, "audio/webm")},
        )
        assert resp.status_code == 504


def test_transcribe_returns_word_confidences_and_preserves_editable_flow(test_settings) -> None:
    stt = CountingSTTProvider(
        TranscriptionResult(
            text="Explain quantum tunneling simply",
            detected_language="en",
            confidence=0.81,
            is_clear=True,
            word_confidences=[
                WordConfidence(word="Explain", confidence=0.96, start=0.0, end=0.4),
                WordConfidence(word="quantum", confidence=0.92, start=0.45, end=0.9),
                WordConfidence(word="tunneling", confidence=0.54, start=0.95, end=1.4),
                WordConfidence(word="simply", confidence=0.89, start=1.45, end=1.8),
            ],
        )
    )
    with _client_with_stt(test_settings, stt) as client:
        resp = client.post(
            "/api/voice/transcribe",
            files={"audio": ("en.webm", b"x" * 500, "audio/webm")},
            data={"preferred_language": "auto", "request_id": "req-wc-1"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["transcript"] == "Explain quantum tunneling simply"
        assert len(body["word_confidences"]) == 4
        assert body["word_confidences"][2]["word"] == "tunneling"
        assert body["word_confidences"][2]["confidence"] == 0.54


def test_transcribe_populates_word_confidences_fallback_when_provider_omits_words(
    test_settings,
) -> None:
    stt = CountingSTTProvider(
        TranscriptionResult(
            text="Hello VaaniFlow studio",
            detected_language="en",
            confidence=0.88,
            is_clear=True,
        )
    )
    with _client_with_stt(test_settings, stt) as client:
        resp = client.post(
            "/api/voice/transcribe",
            files={"audio": ("fallback.webm", b"x" * 500, "audio/webm")},
        )
        assert resp.status_code == 200
        body = resp.json()
        words = [w["word"] for w in body["word_confidences"]]
        assert words == ["Hello", "VaaniFlow", "studio"]
        assert all(w["confidence"] == 0.88 for w in body["word_confidences"])
