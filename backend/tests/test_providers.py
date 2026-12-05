"""Tests for provider factory selection and fallback logic."""

from app.config import Settings
from app.providers.factory import build_providers


def test_factory_builds_default_and_swapped_providers() -> None:
    default_settings = Settings(
        gemini_api_key="g-key",
        groq_api_key="gr-key",
        tavily_api_key="t-key",
    )
    bundle = build_providers(default_settings)
    assert bundle.stt.name == "groq"
    assert bundle.llm.name == "gemini"
    assert bundle.tts is not None and bundle.tts.name == "edge"
    assert bundle.search is not None and bundle.search.name == "tavily"

    # Single-key / swapped config
    swapped = Settings(
        llm_provider="openai_compat",
        stt_provider="gemini",
        tts_provider="none",
        search_provider="ddg",
        gemini_api_key="g-key",
        openai_compat_api_key="o-key",
    )
    bundle2 = build_providers(swapped)
    assert bundle2.stt.name == "gemini"
    assert bundle2.llm.name == "openai_compat"
    assert bundle2.tts is None
    assert bundle2.search is not None and bundle2.search.name == "ddg"
