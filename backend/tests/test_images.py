"""Tests for image upload validation, serving security, history persistence, and vision forwarding."""

from fastapi.testclient import TestClient

from app.db.repository import ConversationRepository
from app.main import create_app
from app.providers.base import LLMGenerationResult
from app.providers.factory import ProviderBundle
from app.services.orchestrator import TurnOrchestrator
from tests.conftest import FakeLLMProvider, FakeSTTProvider, FakeSearchProvider, FakeTTSProvider

# Minimal valid file magic headers for JPG, PNG, WEBP
VALID_JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
VALID_WEBP_BYTES = b"RIFF\x24\x00\x00\x00WEBPVP8 \x18\x00\x00\x00\x30\x01\x00\x9d\x01\x2a\x01\x00\x01\x00"


class VisionCapturingLLMProvider(FakeLLMProvider):
    def __init__(self) -> None:
        super().__init__()
        self.seen_images: list[list[tuple[bytes, str]]] = []

    async def generate_reply(self, *args, images=None, **kwargs):
        self.seen_images.append(list(images or []))
        res = await super().generate_reply(
            user_message=kwargs.get("user_message") or args[0],
            history=kwargs.get("history") or [],
            preferred_language=kwargs.get("preferred_language", "auto"),
            detected_input_language=kwargs.get("detected_input_language"),
            search_provider=kwargs.get("search_provider"),
            is_language_switch_only=kwargs.get("is_language_switch_only", False),
        )
        return LLMGenerationResult(
            reply_text=f"{res.reply_text} [vision_images={len(images or [])}]",
            response_language=res.response_language,
            knowledge_basis=res.knowledge_basis,
            used_web_search=res.used_web_search,
            search_query=res.search_query,
            sources=res.sources,
        )


def _make_client(test_settings, llm_override=None):
    app = create_app(test_settings)
    bundle = ProviderBundle(
        stt=FakeSTTProvider(),
        llm=llm_override or VisionCapturingLLMProvider(),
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


def test_upload_valid_image_formats_and_serve(test_settings) -> None:
    with _make_client(test_settings) as client:
        for fname, payload, expected_mime in (
            ("sample.jpg", VALID_JPEG_BYTES, "image/jpeg"),
            ("sample.png", VALID_PNG_BYTES, "image/png"),
            ("sample.webp", VALID_WEBP_BYTES, "image/webp"),
        ):
            resp = client.post(
                "/api/images/upload",
                files={"file": (fname, payload, expected_mime)},
            )
            assert resp.status_code == 200
            meta = resp.json()
            assert meta["mime_type"] == expected_mime
            assert meta["size_bytes"] == len(payload)
            assert meta["url"].startswith("/api/uploads/images/")

            served = client.get(meta["url"])
            assert served.status_code == 200
            assert served.content == payload


def test_reject_unsupported_and_oversized_images(test_settings) -> None:
    test_settings.max_image_bytes = 64
    with _make_client(test_settings) as client:
        bad = client.post(
            "/api/images/upload",
            files={"file": ("malware.gif", b"GIF89a......", "image/gif")},
        )
        assert bad.status_code == 415

        empty = client.post(
            "/api/images/upload",
            files={"file": ("empty.png", b"", "image/png")},
        )
        assert empty.status_code == 400

        too_big = client.post(
            "/api/images/upload",
            files={"file": ("huge.png", VALID_PNG_BYTES + b"0" * 100, "image/png")},
        )
        assert too_big.status_code == 413

        traversal = client.get("/api/uploads/images/..%2F..%2Fsecret.png")
        assert traversal.status_code in (400, 404)


def test_vision_turn_forwards_images_and_persists_in_history(test_settings) -> None:
    vision_llm = VisionCapturingLLMProvider()
    with _make_client(test_settings, llm_override=vision_llm) as client:
        up = client.post(
            "/api/images/upload",
            files={"file": ("diagram.png", VALID_PNG_BYTES, "image/png")},
        )
        assert up.status_code == 200
        attachment = up.json()

        turn = client.post(
            "/api/chat/turn",
            json={
                "message": "What does this diagram show?",
                "preferred_language": "en",
                "include_audio": False,
                "attachments": [attachment],
            },
        )
        assert turn.status_code == 200
        body = turn.json()
        assert "[vision_images=1]" in body["reply_text"]
        assert len(body["user_attachments"]) == 1
        assert body["user_attachments"][0]["stored_name"] == attachment["stored_name"]
        assert len(vision_llm.seen_images) == 1
        assert vision_llm.seen_images[0] == [(VALID_PNG_BYTES, "image/png")]

        # Follow-up question without re-uploading still accesses recent image context
        followup = client.post(
            "/api/chat/turn",
            json={
                "message": "What color is the top corner?",
                "conversation_id": body["conversation_id"],
                "preferred_language": "en",
                "include_audio": False,
            },
        )
        assert followup.status_code == 200
        assert "[vision_images=1]" in followup.json()["reply_text"]

        # History endpoint preserves user attachments
        detail = client.get(f"/api/conversations/{body['conversation_id']}")
        assert detail.status_code == 200
        user_msgs = [m for m in detail.json()["messages"] if m["role"] == "user"]
        assert len(user_msgs[0]["attachments"]) == 1
        assert user_msgs[0]["attachments"][0]["filename"] == "diagram.png"
