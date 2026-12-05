"""Tavily web search adapter."""

import asyncio
from tavily import TavilyClient

from app.models.schemas import SearchSource
from app.providers.search.utils import normalize_search_sources


class TavilySearchProvider:
    """Real-time web search using Tavily API."""

    name = "tavily"

    def __init__(self, api_key: str) -> None:
        if not api_key:
            raise ValueError("TAVILY_API_KEY is required when SEARCH_PROVIDER=tavily.")
        self._client = TavilyClient(api_key=api_key)

    async def search(self, query: str, max_results: int = 5) -> list[SearchSource]:
        q_lower = query.lower()
        is_news = any(
            token in q_lower
            for token in (
                "news",
                "today",
                "latest",
                "recent",
                "breaking",
                "announced",
                "update",
                "headline",
            )
        )

        def _run() -> dict:
            kwargs: dict = {
                "query": query,
                "search_depth": "basic",
                "max_results": max_results,
                "include_answer": False,
            }
            if is_news:
                kwargs["topic"] = "news"
            return self._client.search(**kwargs)

        payload = await asyncio.to_thread(_run)
        items = payload.get("results", []) if isinstance(payload, dict) else []
        return normalize_search_sources(items)
