"""Tests for Universal Voice Intelligence: answer modes, research grounding, action cards, history follow-ups, and opt-in memory."""

from fastapi.testclient import TestClient

from app.db.repository import ConversationRepository
from app.main import create_app
from app.providers.base import LLMGenerationResult
from app.providers.factory import ProviderBundle
from app.services.orchestrator import TurnOrchestrator
from app.services.prompts import resolve_turn_language
from tests.conftest import FakeSTTProvider, FakeSearchProvider, FakeTTSProvider


class UniversalIntelligenceMockLLM:
    name = "ui_mock_llm"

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
        answer_mode: str = "quick",
        research_mode: bool = False,
        memory_context: list[str] | None = None,
    ) -> LLMGenerationResult:
        self.calls.append(
            {
                "user_message": user_message,
                "history": list(history),
                "preferred_language": preferred_language,
                "answer_mode": answer_mode,
                "research_mode": research_mode,
                "memory_context": list(memory_context or []),
            }
        )
        sources = []
        used_search = False
        if research_mode and search_provider is not None:
            sources = await search_provider.search(user_message, max_results=2)
            used_search = len(sources) > 0

        lang = preferred_language if preferred_language in ("en", "hi", "mr") else "en"
        if "compare" in user_message.lower():
            reply = "- Speed: Faster for streaming\n- Accuracy: High grounding with citations"
        elif answer_mode == "step_by_step" or "plan" in user_message.lower():
            reply = "1. Pick core topic\n2. Practice daily\n3. Review progress"
        else:
            reply = f"Here is a {answer_mode} answer grounded for you."

        return LLMGenerationResult(
            reply_text=reply,
            response_language=lang,
            knowledge_basis="web_search" if used_search else "model_knowledge",
            used_web_search=used_search,
            search_status="success" if used_search else "not_needed",
            search_query=user_message if used_search else None,
            sources=sources,
        )


def test_code_switching_minglish_and_hinglish_detection() -> None:
    lang_mr, _, _ = resolve_turn_language(
        user_message="Mala Python ahe kaay te saanga",
        preferred_language="auto",
    )
    assert lang_mr == "mr"

    lang_hi, _, _ = resolve_turn_language(
        user_message="Mujhe AI kya hai batao",
        preferred_language="auto",
    )
    assert lang_hi == "hi"


def test_universal_voice_intelligence_end_to_end(test_settings) -> None:
    app = create_app(test_settings)
    llm = UniversalIntelligenceMockLLM()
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
        # 1. Opt-in memory starts disabled for privacy
        mem_init = client.get("/api/memory").json()
        assert mem_init["enabled"] is False
        assert mem_init["items"] == []

        # 2. Stating "Remember that ..." proposes memory_suggestion without auto-saving
        turn1 = client.post(
            "/api/chat/turn",
            json={
                "message": "Remember that I am building robotics prototypes in Marathi",
                "preferred_language": "auto",
                "answer_mode": "beginner",
                "research_mode": True,
                "include_audio": False,
            },
        ).json()
        conv_id = turn1["conversation_id"]
        assert turn1["answer_mode"] == "beginner"
        assert turn1["research_mode"] is True
        assert turn1["used_web_search"] is True
        assert turn1["sources"][0]["published_date"] is not None
        assert turn1["memory_used"] is False
        assert turn1["memory_suggestion"] is not None
        assert len(client.get("/api/memory").json()["items"]) == 0

        # 3. Approve memory + enable privacy opt-in
        saved = client.post(
            "/api/memory",
            json={"content": "Building robotics prototypes", "category": "goal"},
        )
        assert saved.status_code == 201
        mem_id = saved.json()["id"]

        enabled = client.patch("/api/memory/settings", json={"enabled": True}).json()
        assert enabled["enabled"] is True
        assert len(enabled["items"]) == 1

        # 4. Next turn in step_by_step mode uses approved memory and produces plan action card + history follow-ups
        turn2 = client.post(
            "/api/chat/turn",
            json={
                "message": "Create a weekend study plan for Kubernetes",
                "conversation_id": conv_id,
                "preferred_language": "en",
                "answer_mode": "step_by_step",
                "include_audio": False,
            },
        ).json()
        assert turn2["memory_used"] is True
        assert llm.calls[-1]["memory_context"] == ["Building robotics prototypes"]
        assert turn2["action_card"]["card_type"] == "plan"
        assert len(turn2["action_card"]["items"]) == 3
        assert any("Kubernetes" in q for q in turn2["follow_up_questions"])

        # 5. History-anchored follow-up question keeps topic when pronoun follow-up is sent
        turn3 = client.post(
            "/api/chat/turn",
            json={
                "message": "Give examples",
                "conversation_id": conv_id,
                "preferred_language": "en",
                "answer_mode": "quick",
                "include_audio": False,
            },
        ).json()
        assert any("Kubernetes" in q or "robotics" in q.lower() for q in turn3["follow_up_questions"])

        # 6. Delete + wipe memory works cleanly
        assert client.delete(f"/api/memory/{mem_id}").status_code == 200
        assert client.get("/api/memory").json()["items"] == []
        client.post("/api/memory", json={"content": "Test clear", "category": "context"})
        cleared = client.delete("/api/memory").json()
        assert cleared["deleted_count"] == 1
