"""DuckDuckGo web search fallback adapter (no API key required)."""

import asyncio
from ddgs import DDGS
from ddgs.exceptions import DDGSException

from app.models.schemas import SearchSource
from app.providers.search.utils import normalize_search_sources


class DuckDuckGoSearchProvider:
    """Zero-key web search adapter backed by DuckDuckGo."""

    name = "ddg"

    async def search(self, query: str, max_results: int = 5) -> list[SearchSource]:
        def _run() -> list[dict]:
            try:
                with DDGS() as ddgs:
                    return list(ddgs.text(query, max_results=max_results))
            except DDGSException as exc:
                if "no results" in str(exc).lower():
                    return []
                raise

        results = await asyncio.to_thread(_run)
        return normalize_search_sources(results)
