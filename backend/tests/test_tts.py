"""Tests for multilingual speech synthesis, long-response chunking, voice fallback, and text fallback."""

from unittest.mock import AsyncMock, patch
import pytest

from app.config import Settings
from app.providers.factory import build_providers
from app.providers.tts.edge_tts_provider import EdgeTTSProvider
from app.services.orchestrator import TurnOrchestrator
from app.services.prompts import chunk_text_for_tts
from tests.conftest import FakeLLMProvider, FakeSTTProvider, FakeSearchProvider


def test_chunk_text_for_tts_splits_long_responses_cleanly() -> None:
    sentence = "VaaniFlow explains complex topics clearly in multiple languages. "
    long_text = "- First point\n" + (sentence * 25)
    chunks = chunk_text_for_tts(long_text, max_chunk_chars=300, max_total_chars=1200)

    assert len(chunks) >= 2
    assert all(len(c) <= 300 for c in chunks)
    assert sum(len(c) for c in chunks) <= 1200
    assert chunks[0].startswith("First point.")


@pytest.mark.asyncio
async def test_edge_tts_dynamic_voice_fallback_and_unavailable_handling() -> None:
    provider = EdgeTTSProvider()
    seen_voices: list[str] = []

    async def fake_synth_chunk(text: str, voice: str) -> bytes:
        seen_voices.append(voice)
        if voice == "mr-IN-AarohiNeural":
            raise RuntimeError("Primary voice temporarily unavailable")
        return b"ID3_FAKE_MP3"

    with patch.object(provider, "_synthesize_chunk", side_effect=fake_synth_chunk):
        res = await provider.synthesize("नमस्कार, मी मदत करू शकतो.", language="mr")

    assert res is not None
    assert seen_voices == ["mr-IN-AarohiNeural", "mr-IN-ManoharNeural"]
    assert res.voice_used == "mr-IN-ManoharNeural"

    # When all candidate voices fail, return None gracefully for text fallback
    with patch.object(
        provider, "_synthesize_chunk", new=AsyncMock(side_effect=RuntimeError("Offline"))
    ):
        failed = await provider.synthesize("Hello world", language="en")
    assert failed is None


@pytest.mark.asyncio
async def test_orchestrator_falls_back_to_text_when_tts_unavailable(test_settings, repo) -> None:
    failing_tts = EdgeTTSProvider()
    with patch.object(
        failing_tts, "synthesize", new=AsyncMock(side_effect=RuntimeError("TTS down"))
    ):
        orchestrator = TurnOrchestrator(
            settings=test_settings,
            repo=repo,
            stt=FakeSTTProvider(),
            llm=FakeLLMProvider(),
            tts=failing_tts,
            search=FakeSearchProvider(),
        )
        resp = await orchestrator.handle_text_turn(
            message="Explain gravity",
            preferred_language="en",
            include_audio=True,
        )

    assert resp.reply_text
    assert resp.audio_base64 is None


def test_factory_supports_openai_compat_tts() -> None:
    s = Settings(
        gemini_api_key="g-key",
        groq_api_key="gr-key",
        tts_provider="openai_compat",
        openai_compat_api_key="o-key",
    )
    bundle = build_providers(s)
    assert bundle.tts is not None
    assert bundle.tts.name == "openai_compat"
