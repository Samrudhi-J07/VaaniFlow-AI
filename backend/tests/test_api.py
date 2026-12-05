"""FastAPI endpoint, timeout, failure, CORS, and security validation tests."""

import asyncio
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.repository import ConversationRepository
from app.main import create_app
from app.providers.base import ProviderError
from app.providers.factory import ProviderBundle
from app.services.orchestrator import TurnOrchestrator
from tests.conftest import FakeLLMProvider, FakeSTTProvider, FakeSearchProvider, FakeTTSProvider


class SlowLLMProvider(FakeLLMProvider):
    async def generate_reply(self, *args, **kwargs):
        await asyncio.sleep(0.3)
        return await super().generate_reply(*args, **kwargs)


class FailingLLMProvider(FakeLLMProvider):
    async def generate_reply(self, *args, **kwargs):
        raise ProviderError("Simulated upstream outage with secret=DO_NOT_LEAK")


def _make_test_client(test_settings, llm_override=None):
    app = create_app(test_settings)
    bundle = ProviderBundle(
        stt=FakeSTTProvider(),
        llm=llm_override or FakeLLMProvider(),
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
    return TestClient(app)


def test_health_and_conversation_crud(test_settings) -> None:
    with _make_test_client(test_settings) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"
        assert health.headers.get("x-content-type-options") == "nosniff"
        assert health.headers.get("x-frame-options") == "DENY"
        assert health.headers.get("referrer-policy") == "no-referrer"

        turn = client.post(
            "/api/chat/turn",
            json={"message": "Explain black holes simply", "preferred_language": "en"},
        )
        assert turn.status_code == 200
        conv_id = turn.json()["conversation_id"]

        listed = client.get("/api/conversations")
        assert listed.status_code == 200
        assert any(c["id"] == conv_id for c in listed.json())

        detail = client.get(f"/api/conversations/{conv_id}")
        assert detail.status_code == 200
        assert len(detail.json()["messages"]) == 2

        deleted = client.delete(f"/api/conversations/{conv_id}")
        assert deleted.status_code == 200
        assert client.get(f"/api/conversations/{conv_id}").status_code == 404


def test_voice_upload_rejects_bad_mime_and_oversized_files(test_settings) -> None:
    with _make_test_client(test_settings) as client:
        bad_mime = client.post(
            "/api/voice/turn",
            files={"audio": ("script.txt", b"hello world" * 20, "text/plain")},
        )
        assert bad_mime.status_code == 415

        too_big = client.post(
            "/api/voice/turn",
            files={"audio": ("big.webm", b"a" * 3000, "audio/webm")},
        )
        assert too_big.status_code == 413


def test_blank_message_validation_and_cors_headers(test_settings) -> None:
    with _make_test_client(test_settings) as client:
        blank = client.post(
            "/api/chat/turn",
            json={"message": "    ", "preferred_language": "en"},
        )
        assert blank.status_code == 422

        preflight = client.options(
            "/api/chat/turn",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "POST",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == "http://localhost:5173"

        vercel_preflight = client.options(
            "/api/auth/login",
            headers={
                "Origin": "https://vaani-flow-ai.vercel.app",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Content-Type,Authorization,X-Guest-Session",
            },
        )
        assert vercel_preflight.status_code == 200
        assert vercel_preflight.headers.get("access-control-allow-origin") == "https://vaani-flow-ai.vercel.app"

        vercel_preview_preflight = client.options(
            "/api/auth/login",
            headers={
                "Origin": "https://vaani-flow-io5yubpeg-sam-cb2e.vercel.app",
                "Access-Control-Request-Method": "POST",
            },
        )
        assert vercel_preview_preflight.status_code == 200
        assert vercel_preview_preflight.headers.get("access-control-allow-origin") == "https://vaani-flow-io5yubpeg-sam-cb2e.vercel.app"


def test_provider_timeout_returns_504_and_does_not_fabricate(tmp_path) -> None:
    fast_timeout_settings = Settings(
        sqlite_db_path=str(tmp_path / "timeout.db"),
        gemini_api_key="test",
        groq_api_key="test",
        tavily_api_key="test",
        provider_timeout_seconds=0.05,
    )
    with _make_test_client(fast_timeout_settings, llm_override=SlowLLMProvider()) as client:
        resp = client.post(
            "/api/chat/turn",
            json={"message": "Hello?", "preferred_language": "en"},
        )
        assert resp.status_code == 504
        assert "timed out" in resp.json()["detail"].lower()

        convs = client.get("/api/conversations").json()
        # Conversation shell may exist, but 0 messages were fabricated or saved
        assert all(c["message_count"] == 0 for c in convs)


def test_provider_failure_returns_502_without_leaking_details(test_settings) -> None:
    with _make_test_client(test_settings, llm_override=FailingLLMProvider()) as client:
        resp = client.post(
            "/api/chat/turn",
            json={"message": "Hello?", "preferred_language": "en"},
        )
        assert resp.status_code == 502
        detail = resp.json()["detail"]
        assert "DO_NOT_LEAK" not in detail


def test_unconfigured_providers_return_503_gracefully(tmp_path) -> None:
    empty_settings = Settings(
        sqlite_db_path=str(tmp_path / "empty.db"),
        gemini_api_key="",
        groq_api_key="",
        tavily_api_key="",
        openai_compat_api_key="",
    )
    with TestClient(create_app(empty_settings)) as client:
        assert client.get("/api/health").status_code == 200
        resp = client.post("/api/chat/turn", json={"message": "Hi"})
        assert resp.status_code == 503
