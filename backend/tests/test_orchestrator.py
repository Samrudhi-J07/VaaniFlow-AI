"""Tests for TurnOrchestrator pipeline, context memory, search grounding, and clarity recovery."""

import pytest

from app.providers.base import TranscriptionResult
from app.services.orchestrator import TurnOrchestrator
from tests.conftest import FakeLLMProvider, FakeSTTProvider, FakeSearchProvider, FakeTTSProvider


@pytest.mark.asyncio
async def test_voice_turn_with_search_grounding_and_followup(test_settings, repo) -> None:
    llm = FakeLLMProvider()
    orchestrator = TurnOrchestrator(
        settings=test_settings,
        repo=repo,
        stt=FakeSTTProvider(),
        llm=llm,
        tts=FakeTTSProvider(),
        search=FakeSearchProvider(),
    )

    first = await orchestrator.handle_voice_turn(
        audio_bytes=b"x" * 500,
        filename="q1.webm",
        content_type="audio/webm",
        preferred_language="auto",
    )

    assert first.used_web_search is True
    assert first.knowledge_basis == "web_search"
    assert len(first.sources) == 1
    assert first.sources[0].url == "https://example.com/pune-weather"
    assert first.audio_base64 is not None
    assert first.needs_clarification is False

    # Follow-up turn in the same conversation should receive prior history
    second = await orchestrator.handle_text_turn(
        message="What should I wear?",
        conversation_id=first.conversation_id,
        preferred_language="auto",
        include_audio=False,
    )
    assert second.conversation_id == first.conversation_id
    assert second.used_web_search is False
    assert second.knowledge_basis == "model_knowledge"
    assert len(llm.seen_histories[1]) == 2  # user + assistant from turn 1


@pytest.mark.asyncio
async def test_unclear_or_short_audio_recovers_gracefully(test_settings, repo) -> None:
    unclear_stt = FakeSTTProvider(
        TranscriptionResult(
            text="",
            detected_language="mr",
            confidence=0.1,
            is_clear=False,
            reason="low_speech_clarity",
        )
    )
    orchestrator = TurnOrchestrator(
        settings=test_settings,
        repo=repo,
        stt=unclear_stt,
        llm=FakeLLMProvider(),
        tts=FakeTTSProvider(),
        search=FakeSearchProvider(),
    )

    # 1. Audio below min_audio_bytes
    short_resp = await orchestrator.handle_voice_turn(
        audio_bytes=b"tiny",
        filename="short.webm",
        content_type="audio/webm",
        preferred_language="mr",
    )
    assert short_resp.needs_clarification is True
    assert short_resp.clarity_reason == "audio_too_short"
    assert short_resp.response_language == "mr"
    assert short_resp.knowledge_basis == "clarification"

    # 2. Mumbled / low-clarity STT
    unclear_resp = await orchestrator.handle_voice_turn(
        audio_bytes=b"x" * 500,
        filename="noisy.webm",
        content_type="audio/webm",
        conversation_id=short_resp.conversation_id,
        preferred_language="auto",
    )
    assert unclear_resp.needs_clarification is True
    assert unclear_resp.response_language == "mr"

    # Unclear turns should not pollute persisted conversation messages
    conv = await repo.get_conversation(short_resp.conversation_id)
    assert conv is not None
    assert len(conv.messages) == 0
