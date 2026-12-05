"""Factory that builds configured provider adapters from application settings."""

from dataclasses import dataclass
from typing import Optional

from app.config import Settings
from app.providers.base import (
    ImageGenerationProvider,
    LLMProvider,
    STTProvider,
    SearchProvider,
    TTSProvider,
)
from app.providers.image.fallback_image import FallbackImageProvider
from app.providers.image.gemini_image import GeminiImageProvider
from app.providers.image.openai_compat_image import OpenAICompatImageProvider
from app.providers.image.pollinations_image import PollinationsImageProvider
from app.providers.llm.gemini_llm import GeminiLLMProvider
from app.providers.llm.openai_compat import OpenAICompatLLMProvider
from app.providers.search.ddg_search import DuckDuckGoSearchProvider
from app.providers.search.tavily_search import TavilySearchProvider
from app.providers.search.utils import GuardedSearchProvider
from app.providers.stt.gemini_stt import GeminiSTTProvider
from app.providers.stt.groq_whisper import GroqWhisperSTTProvider
from app.providers.stt.openai_compat_stt import OpenAICompatSTTProvider
from app.providers.tts.edge_tts_provider import EdgeTTSProvider
from app.providers.tts.openai_compat_tts import OpenAICompatTTSProvider


@dataclass
class ProviderBundle:
    """Active provider instances used by the TurnOrchestrator."""

    stt: STTProvider
    llm: LLMProvider
    tts: Optional[TTSProvider]
    search: Optional[SearchProvider]
    image: Optional[ImageGenerationProvider] = None


def build_providers(settings: Settings) -> ProviderBundle:
    """Instantiate STT, LLM, TTS, and Search adapters from environment settings."""
    # 1. STT
    if settings.stt_provider == "groq":
        if settings.groq_api_key:
            stt: STTProvider = GroqWhisperSTTProvider(
                api_key=settings.groq_api_key,
                model=settings.groq_whisper_model,
            )
        elif settings.gemini_api_key:
            # Graceful single-key fallback if user only set GEMINI_API_KEY
            stt = GeminiSTTProvider(
                api_key=settings.gemini_api_key,
                model=settings.gemini_model,
            )
        else:
            raise ValueError("Configure GROQ_API_KEY (or GEMINI_API_KEY) for STT.")
    elif settings.stt_provider == "gemini":
        stt = GeminiSTTProvider(
            api_key=settings.gemini_api_key,
            model=settings.gemini_model,
        )
    elif settings.stt_provider == "openai_compat":
        stt = OpenAICompatSTTProvider(
            base_url=settings.openai_compat_base_url,
            api_key=settings.openai_compat_api_key,
            model=settings.openai_compat_stt_model,
        )
    else:
        raise ValueError(f"Unsupported STT_PROVIDER: {settings.stt_provider}")

    # 2. LLM
    if settings.llm_provider == "gemini":
        llm: LLMProvider = GeminiLLMProvider(
            api_key=settings.gemini_api_key,
            model=settings.gemini_model,
            max_output_tokens=settings.llm_max_output_tokens,
            max_retries=settings.llm_max_retries,
            timeout_seconds=settings.provider_timeout_seconds,
        )
    elif settings.llm_provider == "openai_compat":
        llm = OpenAICompatLLMProvider(
            base_url=settings.openai_compat_base_url,
            api_key=settings.openai_compat_api_key,
            model=settings.openai_compat_model,
            max_output_tokens=settings.llm_max_output_tokens,
        )
    else:
        raise ValueError(f"Unsupported LLM_PROVIDER: {settings.llm_provider}")

    # 3. TTS
    tts: Optional[TTSProvider] = None
    if settings.tts_provider == "edge":
        tts = EdgeTTSProvider(rate=settings.tts_rate)
    elif settings.tts_provider == "openai_compat":
        tts = OpenAICompatTTSProvider(
            base_url=settings.openai_compat_base_url,
            api_key=settings.openai_compat_api_key,
            model=settings.openai_compat_tts_model,
            voice=settings.openai_compat_tts_voice,
        )

    # 4. Search (wrapped with rate limit, timeout, and URL sanitization)
    search: Optional[SearchProvider] = None
    if settings.search_provider == "tavily":
        raw_search: SearchProvider = (
            TavilySearchProvider(api_key=settings.tavily_api_key)
            if settings.tavily_api_key
            else DuckDuckGoSearchProvider()
        )
        search = GuardedSearchProvider(
            raw_search,
            max_per_minute=settings.search_rate_limit_per_minute,
            timeout_seconds=settings.search_timeout_seconds,
        )
    elif settings.search_provider == "ddg":
        search = GuardedSearchProvider(
            DuckDuckGoSearchProvider(),
            max_per_minute=settings.search_rate_limit_per_minute,
            timeout_seconds=settings.search_timeout_seconds,
        )

    # 5. Image Generation (auto picks primary API + free-tier Flux fallback)
    image: Optional[ImageGenerationProvider] = None
    if settings.image_provider == "auto":
        pollinations = PollinationsImageProvider(
            model=settings.pollinations_image_model,
            api_key=settings.pollinations_api_key,
            timeout_seconds=settings.image_gen_timeout_seconds,
        )
        if settings.gemini_api_key:
            primary_img = GeminiImageProvider(
                api_key=settings.gemini_api_key,
                model=settings.gemini_image_model,
                timeout_seconds=settings.image_gen_timeout_seconds,
            )
            image = FallbackImageProvider(primary=primary_img, fallback=pollinations)
        elif settings.openai_compat_api_key:
            primary_img = OpenAICompatImageProvider(
                base_url=settings.openai_compat_base_url,
                api_key=settings.openai_compat_api_key,
                model=settings.openai_compat_image_model,
                timeout_seconds=settings.image_gen_timeout_seconds,
            )
            image = FallbackImageProvider(primary=primary_img, fallback=pollinations)
        else:
            image = pollinations
    elif settings.image_provider == "gemini" and settings.gemini_api_key:
        image = GeminiImageProvider(
            api_key=settings.gemini_api_key,
            model=settings.gemini_image_model,
            timeout_seconds=settings.image_gen_timeout_seconds,
        )
    elif settings.image_provider == "pollinations":
        image = PollinationsImageProvider(
            model=settings.pollinations_image_model,
            api_key=settings.pollinations_api_key,
            timeout_seconds=settings.image_gen_timeout_seconds,
        )
    elif settings.image_provider == "openai_compat" and settings.openai_compat_api_key:
        image = OpenAICompatImageProvider(
            base_url=settings.openai_compat_base_url,
            api_key=settings.openai_compat_api_key,
            model=settings.openai_compat_image_model,
            timeout_seconds=settings.image_gen_timeout_seconds,
        )

    return ProviderBundle(stt=stt, llm=llm, tts=tts, search=search, image=image)
