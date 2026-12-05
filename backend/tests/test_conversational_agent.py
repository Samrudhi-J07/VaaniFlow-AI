"""Tests for natural conversational flow: session language continuity, explicit switches, and SSE streaming."""

import json
from fastapi.testclient import TestClient

from app.db.repository import ConversationRepository
from app.main import create_app
from app.providers.base import LLMGenerationResult
from app.providers.factory import ProviderBundle
from app.services.orchestrator import TurnOrchestrator
from app.services.prompts import detect_explicit_language_request, resolve_turn_language
from tests.conftest import FakeSTTProvider, FakeSearchProvider, FakeTTSProvider


class ConversationalMockLLM:
    name = "conv_mock_llm"

    def __init__(self) -> None:
        self.calls: list[dict] = []

    async def generate_reply(
        self,
        user_message: str,
        history: list[dict[str, str]],
        preferred_language: str = "auto",
        detected_input_language: str | None = None,
        search_provider=None,
        is_language_switch_only: bool = False,
    ) -> LLMGenerationResult:
        self.calls.append(
            {
                "user_message": user_message,
                "history": list(history),
                "preferred_language": preferred_language,
                "is_language_switch_only": is_language_switch_only,
            }
        )
        lang = preferred_language if preferred_language in ("en", "hi", "mr") else "en"
        return LLMGenerationResult(
            reply_text=f"[{lang}] Reply to '{user_message}' (history={len(history)}, switch={is_language_switch_only})",
            response_language=lang,
            knowledge_basis="model_knowledge",
            used_web_search=False,
            search_status="not_needed",
            sources=[],
        )


def test_explicit_language_request_and_session_continuity() -> None:
    # Turn 1: User asks in English for Marathi explanation
    lang1, pure1 = detect_explicit_language_request("Explain AI in Marathi.")
    assert lang1 == "mr" and pure1 is False

    # Turn 2: Follow-up in English -> continues in Marathi due to last_assistant_language="mr"
    target2, pure2, sw2 = resolve_turn_language(
        user_message="Now give me three applications.",
        preferred_language="auto",
        last_assistant_language="mr",
        detected_input_language="en",
    )
    assert target2 == "mr" and pure2 is False and sw2 is None

    # Turn 3: Explicit language switch ("English please.") -> switches to English
    target3, pure3, sw3 = resolve_turn_language(
        user_message="English please.",
        preferred_language="mr",
        last_assistant_language="mr",
        detected_input_language="en",
    )
    assert target3 == "en" and pure3 is True and sw3 == "en"


def test_three_turn_marathi_followup_and_english_switch_via_stream(test_settings) -> None:
    app = create_app(test_settings)
    llm = ConversationalMockLLM()
    bundle = ProviderBundle(
        stt=FakeSTTProvider(),
        llm=llm,
        tts=FakeTTSProvider(),
        search=FakeSearchProvider(),
    )
    app.state.providers = bundle
    repo = ConversationRepository(test_settings.sqlite_db_path)
    app.state.orchestrator = TurnOrchestrator(
        settings=test_settings,
        repo=repo,
        stt=bundle.stt,
        llm=llm,
        tts=bundle.tts,
        search=bundle.search,
    )

    with TestClient(app) as client:
        # Turn 1: Explain AI in Marathi (preferred_language starts as auto)
        t1 = client.post(
            "/api/chat/turn",
            json={"message": "Explain AI in Marathi.", "preferred_language": "auto"},
        ).json()
        conv_id = t1["conversation_id"]
        assert t1["response_language"] == "mr"
        assert t1["switched_language"] == "mr"

        # Turn 2: Follow-up in English with preferred_language still auto -> stays Marathi!
        t2 = client.post(
            "/api/chat/turn",
            json={
                "message": "Now give me three applications.",
                "conversation_id": conv_id,
                "preferred_language": "auto",
            },
        ).json()
        assert t2["response_language"] == "mr"
        assert len(llm.calls[1]["history"]) == 2

        # Turn 3: Streamed "English please." -> switches cleanly to English with full 4-msg context!
        with client.stream(
            "POST",
            "/api/chat/stream",
            json={
                "message": "English please.",
                "conversation_id": conv_id,
                "preferred_language": "mr",
                "include_audio": True,
            },
        ) as stream_resp:
            assert stream_resp.status_code == 200
            raw_body = "".join(stream_resp.iter_text())

        assert "event: status" in raw_body
        assert "event: delta" in raw_body
        assert "event: done" in raw_body

        # Parse final done event payload
        done_lines = [
            line[5:].strip()
            for line in raw_body.splitlines()
            if line.startswith("data:") and '"conversation_id"' in line
        ]
        done_payload = json.loads(done_lines[-1])
        assert done_payload["response_language"] == "en"
        assert done_payload["switched_language"] == "en"
        assert llm.calls[2]["is_language_switch_only"] is True
        assert len(llm.calls[2]["history"]) == 4
