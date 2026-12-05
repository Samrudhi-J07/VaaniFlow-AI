"""Shared pytest fixtures with deterministic in-memory/mock providers."""

from pathlib import Path
from typing import Optional
import pytest
import pytest_asyncio

from app.config import Settings
from app.db.database import init_db
from app.db.repository import ConversationRepository
from app.models.schemas import SearchSource
from app.providers.base import LLMGenerationResult, SearchProvider, TTSResult, TranscriptionResult


class FakeSTTProvider:
    name = "fake_stt"

    def __init__(self, result: Optional[TranscriptionResult] = None) -> None:
        self.result = result or TranscriptionResult(
            text="What is the weather in Pune today?",
            detected_language="en",
            confidence=0.95,
            is_clear=True,
        )

    async def transcribe(
        self,
        audio_bytes: bytes,
        filename: str,
        content_type: str,
        language_hint: str = "auto",
    ) -> TranscriptionResult:
        return self.result


class FakeSearchProvider:
    name = "fake_search"

    async def search(self, query: str, max_results: int = 5) -> list[SearchSource]:
        return [
            SearchSource(
                title="Pune Live Weather",
                url="https://example.com/pune-weather",
                snippet="Pune is currently sunny at 28°C.",
                published_date="2026-12-04",
            )
        ]


class FakeLLMProvider:
    name = "fake_llm"

    def __init__(self) -> None:
        self.seen_histories: list[list[dict[str, str]]] = []

    async def generate_reply(
        self,
        user_message: str,
        history: list[dict[str, str]],
        preferred_language: str = "auto",
        detected_input_language: Optional[str] = None,
        search_provider: Optional[SearchProvider] = None,
        is_language_switch_only: bool = False,
    ) -> LLMGenerationResult:
        self.seen_histories.append(list(history))
        if "weather" in user_message.lower() and search_provider is not None:
            sources = await search_provider.search(user_message)
            return LLMGenerationResult(
                reply_text="According to live search, Pune is sunny at 28°C today.",
                response_language="en" if preferred_language == "auto" else preferred_language,
                knowledge_basis="web_search",
                used_web_search=True,
                search_query=user_message,
                sources=sources,
            )

        lang = "mr" if preferred_language == "mr" else ("hi" if preferred_language == "hi" else "en")
        return LLMGenerationResult(
            reply_text=f"Follow-up understood (history={len(history)}): {user_message}",
            response_language=lang,
            knowledge_basis="model_knowledge",
            used_web_search=False,
            sources=[],
        )


class FakeTTSProvider:
    name = "fake_tts"

    async def synthesize(self, text: str, language: str = "en") -> Optional[TTSResult]:
        return TTSResult(
            audio_bytes=b"FAKE_MP3_BYTES",
            mime_type="audio/mpeg",
            voice_used=f"fake-{language}",
        )


@pytest.fixture
def test_settings(tmp_path: Path) -> Settings:
    return Settings(
        sqlite_db_path=str(tmp_path / "test_vaaniflow.db"),
        gemini_api_key="test-key",
        groq_api_key="test-key",
        tavily_api_key="test-key",
        min_audio_bytes=100,
        max_audio_bytes=2048,
        rate_limit_per_minute=20,
    )


@pytest_asyncio.fixture
async def repo(test_settings: Settings) -> ConversationRepository:
    await init_db(test_settings.sqlite_db_path)
    return ConversationRepository(test_settings.sqlite_db_path)
