"""Tests for AI image generation intent detection, endpoint security, streaming events, and persistence."""

import asyncio
from fastapi.testclient import TestClient

from app.db.repository import ConversationRepository
from app.main import create_app
from app.providers.base import GeneratedImageBytes, ProviderError, ProviderQuotaError, ProviderTimeoutError
from app.providers.factory import ProviderBundle
from app.providers.image.fallback_image import FallbackImageProvider
from app.services.orchestrator import TurnOrchestrator
from app.services.prompts import detect_image_generation_intent
from tests.conftest import FakeLLMProvider, FakeSTTProvider, FakeSearchProvider, FakeTTSProvider

TINY_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde"
)


class FakeImageProvider:
    name = "fake_image"

    def __init__(self, fail_mode: str | None = None) -> None:
        self.fail_mode = fail_mode
        self.prompts_seen: list[tuple[str, int, str]] = []

    async def generate_images(
        self, prompt: str, count: int = 1, aspect_ratio: str = "16:9"
    ) -> list[GeneratedImageBytes]:
        self.prompts_seen.append((prompt, count, aspect_ratio))
        if self.fail_mode == "timeout":
            raise ProviderTimeoutError("Timed out generating image.")
        if self.fail_mode == "error":
            raise ProviderError("Rate limit reached.")
        await asyncio.sleep(0.01)
        return [
            GeneratedImageBytes(
                data=TINY_PNG,
                mime_type="image/png",
                revised_prompt=prompt,
            )
            for _ in range(count)
        ]


def _make_client(test_settings, image_override=None):
    app = create_app(test_settings)
    image_provider = image_override if image_override is not None else FakeImageProvider()
    bundle = ProviderBundle(
        stt=FakeSTTProvider(),
        llm=FakeLLMProvider(),
        tts=FakeTTSProvider(),
        search=FakeSearchProvider(),
        image=image_provider,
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
        image=bundle.image,
    )
    return TestClient(app)


def test_intent_detection_explicit_contextual_and_ordinary() -> None:
    # Explicit commands (both singular and plural forms) always trigger
    should_gen, is_explicit, prompt, caption = detect_image_generation_intent(
        "Vaani, generate an image of a futuristic emerald city", auto_visual_mode=False
    )
    assert should_gen is True
    assert is_explicit is True
    assert "emerald city" in prompt.lower()
    assert "emerald city" in caption.lower()

    should_plural, exp_plural, p_plural, c_plural = detect_image_generation_intent(
        "generate images for AI", auto_visual_mode=False
    )
    assert should_plural is True and exp_plural is True
    assert "ai" in p_plural.lower() and c_plural == "AI"

    # Contextual science explanation triggers when auto_visual_mode=True
    should_ctx, exp_ctx, _, _ = detect_image_generation_intent(
        "Explain the structure of a human heart", auto_visual_mode=True
    )
    assert should_ctx is True and exp_ctx is False

    # Disabled auto_visual_mode suppresses contextual generation
    should_off, _, _, _ = detect_image_generation_intent(
        "Explain the structure of a human heart", auto_visual_mode=False
    )
    assert should_off is False

    # Ordinary queries never generate unprompted images
    should_plain, _, _, _ = detect_image_generation_intent(
        "What is 24 multiplied by 17?", auto_visual_mode=True
    )
    assert should_plain is False


def test_stream_turn_emits_image_done_and_persists_in_history(test_settings) -> None:
    fake_img = FakeImageProvider()
    with _make_client(test_settings, image_override=fake_img) as client:
        with client.stream(
            "POST",
            "/api/chat/stream",
            json={
                "message": "Vaani, generate an image of a futuristic emerald city",
                "preferred_language": "en",
                "include_audio": True,
                "auto_visual_mode": True,
            },
        ) as resp:
            assert resp.status_code == 200
            raw_sse = resp.read().decode("utf-8")

        assert "event: text_done" in raw_sse
        assert "event: audio" in raw_sse
        assert "event: image_done" in raw_sse
        assert "event: done" in raw_sse
        assert len(fake_img.prompts_seen) == 1

        # Confirm persisted in conversation history
        convs = client.get("/api/conversations").json()
        assert len(convs) >= 1
        conv_id = convs[0]["id"]
        detail = client.get(f"/api/conversations/{conv_id}").json()
        assistant_msgs = [m for m in detail["messages"] if m["role"] == "assistant"]
        assert len(assistant_msgs) == 1
        assert len(assistant_msgs[0]["generated_images"]) == 1
        img_url = assistant_msgs[0]["generated_images"][0]["url"]
        assert client.get(img_url).status_code == 200

        # Variations endpoint appends variations onto the same message
        var_resp = client.post(
            "/api/images/generate",
            json={
                "prompt": assistant_msgs[0]["generated_images"][0]["prompt"],
                "message_id": assistant_msgs[0]["id"],
                "conversation_id": conv_id,
                "mode": "variations",
                "count": 2,
                "aspect_ratio": "16:9",
            },
        )
        assert var_resp.status_code == 200
        assert len(var_resp.json()["images"]) == 2

        updated_detail = client.get(f"/api/conversations/{conv_id}").json()
        updated_assistant = [
            m for m in updated_detail["messages"] if m["role"] == "assistant"
        ][0]
        assert len(updated_assistant["generated_images"]) == 3

        # Regenerate replaces cleanly
        regen_resp = client.post(
            "/api/images/generate",
            json={
                "prompt": "Futuristic emerald city at sunset",
                "message_id": assistant_msgs[0]["id"],
                "conversation_id": conv_id,
                "mode": "regenerate",
                "count": 1,
                "aspect_ratio": "16:9",
            },
        )
        assert regen_resp.status_code == 200
        regen_detail = client.get(f"/api/conversations/{conv_id}").json()
        regen_assistant = [
            m for m in regen_detail["messages"] if m["role"] == "assistant"
        ][0]
        assert len(regen_assistant["generated_images"]) == 1


def test_image_generation_errors_and_timeouts_do_not_break_chat(test_settings) -> None:
    with _make_client(test_settings, image_override=FakeImageProvider(fail_mode="error")) as client:
        err_resp = client.post(
            "/api/images/generate",
            json={"prompt": "Draw a neon botanical conservatory", "mode": "generate", "count": 1},
        )
        assert err_resp.status_code == 502

        with client.stream(
            "POST",
            "/api/chat/stream",
            json={
                "message": "Draw a futuristic emerald city",
                "preferred_language": "en",
                "include_audio": False,
            },
        ) as sse_resp:
            assert sse_resp.status_code == 200
            raw_sse = sse_resp.read().decode("utf-8")
            assert "event: text_done" in raw_sse
            assert "event: image_error" in raw_sse
            assert "event: done" in raw_sse

    with _make_client(test_settings, image_override=FakeImageProvider(fail_mode="timeout")) as client:
        timeout_resp = client.post(
            "/api/images/generate",
            json={"prompt": "Visualize orbital rings", "mode": "generate", "count": 1},
        )
        assert timeout_resp.status_code == 504


def test_fallback_image_provider_switches_on_quota_error() -> None:
    class QuotaExhaustedPrimary:
        name = "gemini"

        async def generate_images(self, prompt: str, count: int = 1, aspect_ratio: str = "16:9"):
            raise ProviderQuotaError("FreeTier limit: 0")

    fallback = FakeImageProvider()
    provider = FallbackImageProvider(primary=QuotaExhaustedPrimary(), fallback=fallback)

    images = asyncio.run(provider.generate_images("AI neural network visualization", count=1))
    assert len(images) == 1
    assert images[0].data == TINY_PNG
    assert provider.name == "fake_image"

