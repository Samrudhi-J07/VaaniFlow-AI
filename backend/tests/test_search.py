"""Tests for replaceable web search adapters, LLM search decisions, citations, failures, and rate limits."""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock
import pytest

from app.models.schemas import SearchSource
from app.providers.llm.gemini_llm import GeminiLLMProvider
from app.providers.search.utils import (
    GuardedSearchProvider,
    execute_web_search_tool,
    normalize_search_sources,
)


def test_normalize_search_sources_filters_bad_urls_and_duplicates() -> None:
    raw = [
        {"title": "Good 1", "url": "https://example.com/news", "content": "Valid snippet 1"},
        {"title": "Dup 1", "url": "https://example.com/news", "content": "Duplicate URL"},
        {"title": "XSS", "url": "javascript:alert(1)", "content": "Bad scheme"},
        {"title": "Empty", "url": "https://example.com/empty", "content": "   "},
        {"title": "Good 2", "href": "http://sub.example.org/item", "body": "Valid snippet 2"},
    ]
    cleaned = normalize_search_sources(raw)
    assert len(cleaned) == 2
    assert cleaned[0].url == "https://example.com/news"
    assert cleaned[1].url == "http://sub.example.org/item"


@pytest.mark.asyncio
async def test_gemini_calls_search_for_current_query_and_skips_for_stable_query() -> None:
    provider = GeminiLLMProvider(api_key="fake-key")

    class MockSearch:
        name = "mock_search"

        async def search(self, query: str, max_results: int = 5) -> list[SearchSource]:
            return [
                SearchSource(
                    title="IMD Weather Update",
                    url="https://mausam.imd.gov.in/",
                    snippet="Mumbai temperature is 31°C with clear skies.",
                )
            ]

    guarded = GuardedSearchProvider(MockSearch(), max_per_minute=5, timeout_seconds=5.0)

    # 1. Current weather -> model emits function call for web_search
    first_resp = SimpleNamespace(
        text="",
        function_calls=[SimpleNamespace(name="web_search", args={"query": "Mumbai current weather"})],
        candidates=[SimpleNamespace(content=SimpleNamespace(role="model", parts=[]))],
        usage_metadata=None,
    )
    second_resp = SimpleNamespace(
        text="According to IMD Weather Update, Mumbai is currently 31°C with clear skies.",
        function_calls=[],
        usage_metadata=None,
    )
    mock_generate = AsyncMock(side_effect=[first_resp, second_resp])
    provider._client = SimpleNamespace(
        aio=SimpleNamespace(models=SimpleNamespace(generate_content=mock_generate))
    )

    res_search = await provider.generate_reply(
        user_message="What is the current weather in Mumbai?",
        history=[],
        preferred_language="en",
        search_provider=guarded,
    )
    assert res_search.used_web_search is True
    assert res_search.search_status == "success"
    assert res_search.knowledge_basis == "web_search"
    assert len(res_search.sources) == 1
    assert res_search.sources[0].url == "https://mausam.imd.gov.in/"

    # 2. Stable general knowledge -> model answers directly without web_search
    stable_resp = SimpleNamespace(
        text="Photosynthesis is the process plants use to convert sunlight into energy.",
        function_calls=[],
        usage_metadata=None,
    )
    mock_generate_stable = AsyncMock(return_value=stable_resp)
    provider._client = SimpleNamespace(
        aio=SimpleNamespace(models=SimpleNamespace(generate_content=mock_generate_stable))
    )

    res_stable = await provider.generate_reply(
        user_message="What is photosynthesis?",
        history=[],
        preferred_language="en",
        search_provider=guarded,
    )
    assert res_stable.used_web_search is False
    assert res_stable.search_status == "not_needed"
    assert res_stable.knowledge_basis == "model_knowledge"
    assert res_stable.sources == []


@pytest.mark.asyncio
async def test_search_failure_and_rate_limit_handled_gracefully() -> None:
    class FailingSearch:
        name = "failing"

        async def search(self, query: str, max_results: int = 5) -> list[SearchSource]:
            raise RuntimeError("Upstream 500 error")

    sources, payload, status = await execute_web_search_tool(
        GuardedSearchProvider(FailingSearch(), max_per_minute=5, timeout_seconds=2.0),
        "latest AI news",
    )
    assert sources == []
    assert status == "failed"
    assert payload["status"] == "error"

    class FastSearch:
        name = "fast"

        async def search(self, query: str, max_results: int = 5) -> list[SearchSource]:
            return [
                SearchSource(
                    title="Result",
                    url="https://example.com/1",
                    snippet="Snippet content",
                )
            ]

    rate_limited = GuardedSearchProvider(FastSearch(), max_per_minute=1, timeout_seconds=2.0)
    ok_sources, _, ok_status = await execute_web_search_tool(rate_limited, "query 1")
    assert len(ok_sources) == 1 and ok_status == "success"

    rl_sources, rl_payload, rl_status = await execute_web_search_tool(rate_limited, "query 2")
    assert rl_sources == []
    assert rl_status == "rate_limited"
    assert rl_payload["status"] == "rate_limited"


@pytest.mark.asyncio
async def test_search_timeout_returns_failed_status() -> None:
    class SlowSearch:
        name = "slow"

        async def search(self, query: str, max_results: int = 5) -> list[SearchSource]:
            await asyncio.sleep(0.3)
            return []

    guarded = GuardedSearchProvider(SlowSearch(), max_per_minute=5, timeout_seconds=0.05)
    sources, _, status = await execute_web_search_tool(guarded, "upcoming events")
    assert sources == []
    assert status == "failed"
