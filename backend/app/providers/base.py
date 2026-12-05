"""Provider interfaces and shared DTOs for STT, LLM, TTS, and Search."""

from typing import Optional, Protocol
from pydantic import BaseModel, Field

from app.models.schemas import KnowledgeBasis, SearchSource, SearchStatus, WordConfidence


class ProviderError(Exception):
    """Raised when an upstream AI provider fails or returns invalid output."""


class ProviderQuotaError(ProviderError):
    """Raised when an upstream provider rejects requests due to quota/free-tier limits."""


class ProviderTimeoutError(ProviderError):
    """Raised when an upstream AI provider exceeds the configured timeout."""


class TranscriptionResult(BaseModel):
    """Output from an STT provider."""

    text: str
    detected_language: str = "auto"
    confidence: float = 1.0
    is_clear: bool = True
    reason: Optional[str] = None
    word_confidences: list[WordConfidence] = Field(default_factory=list)


class TokenUsage(BaseModel):
    """Token accounting reported by an LLM provider."""

    prompt_tokens: Optional[int] = None
    output_tokens: Optional[int] = None
    total_tokens: Optional[int] = None


class LLMGenerationResult(BaseModel):
    """Output from an LLM provider (including optional tool-driven search)."""

    reply_text: str
    response_language: str = "en"
    knowledge_basis: KnowledgeBasis = "model_knowledge"
    used_web_search: bool = False
    search_status: SearchStatus = "not_needed"
    search_query: Optional[str] = None
    sources: list[SearchSource] = Field(default_factory=list)
    token_usage: Optional[TokenUsage] = None


class TTSResult(BaseModel):
    """Synthesized speech audio."""

    audio_bytes: bytes
    mime_type: str = "audio/mpeg"
    voice_used: str = ""


class GeneratedImageBytes(BaseModel):
    """Raw image bytes returned by an image-generation provider."""

    data: bytes
    mime_type: str = "image/png"
    revised_prompt: Optional[str] = None


class STTProvider(Protocol):
    """Speech-to-text adapter contract."""

    name: str

    async def transcribe(
        self,
        audio_bytes: bytes,
        filename: str,
        content_type: str,
        language_hint: str = "auto",
    ) -> TranscriptionResult:
        ...


class SearchProvider(Protocol):
    """Live web search adapter contract."""

    name: str

    async def search(self, query: str, max_results: int = 5) -> list[SearchSource]:
        ...


class LLMProvider(Protocol):
    """LLM adapter contract."""

    name: str

    async def generate_reply(
        self,
        user_message: str,
        history: list[dict[str, str]],
        preferred_language: str = "auto",
        detected_input_language: Optional[str] = None,
        search_provider: Optional[SearchProvider] = None,
        is_language_switch_only: bool = False,
    ) -> LLMGenerationResult:
        ...


class TTSProvider(Protocol):
    """Text-to-speech adapter contract."""

    name: str

    async def synthesize(self, text: str, language: str = "en") -> Optional[TTSResult]:
        ...


class ImageGenerationProvider(Protocol):
    """AI image generation adapter contract."""

    name: str

    async def generate_images(
        self,
        prompt: str,
        count: int = 1,
        aspect_ratio: str = "16:9",
    ) -> list[GeneratedImageBytes]:
        ...
