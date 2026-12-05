"""Shared search normalization, URL validation, rate limiting, and tool execution helpers."""

import asyncio
from collections import deque
import logging
import time
from typing import Iterable, Optional
from urllib.parse import urlparse

from app.models.schemas import SearchSource, SearchStatus
from app.providers.base import ProviderError, SearchProvider

logger = logging.getLogger(__name__)


class SearchRateLimitError(ProviderError):
    """Raised when live web search exceeds the configured per-minute rate limit."""


def is_valid_http_url(url: str) -> bool:
    """Allow only absolute http/https URLs."""
    try:
        parsed = urlparse(url.strip())
        return parsed.scheme in ("http", "https") and bool(parsed.netloc)
    except Exception:
        return False


def normalize_search_sources(items: Iterable[dict]) -> list[SearchSource]:
    """Validate, deduplicate, and clean raw search result dictionaries."""
    sources: list[SearchSource] = []
    seen_urls: set[str] = set()
    for item in items:
        url = str(item.get("url") or item.get("href") or item.get("link") or "").strip()
        if not url or not is_valid_http_url(url) or url in seen_urls:
            continue
        title = " ".join(str(item.get("title") or "Web Source").split())
        snippet = " ".join(
            str(item.get("content") or item.get("body") or item.get("snippet") or "").split()
        )
        if not snippet:
            continue
        seen_urls.add(url)
        raw_date = item.get("published_date") or item.get("date")
        clean_date = " ".join(str(raw_date).split())[:32] if raw_date else None
        sources.append(
            SearchSource(
                title=title[:160],
                url=url,
                snippet=snippet[:500],
                published_date=clean_date or None,
            )
        )
    return sources


class GuardedSearchProvider:
    """Wraps any SearchProvider with rate limiting, timeout, and URL validation."""

    def __init__(
        self,
        inner: SearchProvider,
        max_per_minute: int = 12,
        timeout_seconds: float = 10.0,
    ) -> None:
        self._inner = inner
        self.name = inner.name
        self._max_per_minute = max_per_minute
        self._timeout_seconds = timeout_seconds
        self._timestamps: deque[float] = deque()

    def _check_rate_limit(self) -> None:
        if self._max_per_minute <= 0:
            return
        now = time.monotonic()
        while self._timestamps and now - self._timestamps[0] > 60.0:
            self._timestamps.popleft()
        if len(self._timestamps) >= self._max_per_minute:
            raise SearchRateLimitError(
                "Web search rate limit reached. Please wait a moment before searching again."
            )
        self._timestamps.append(now)

    async def search(self, query: str, max_results: int = 5) -> list[SearchSource]:
        clean_query = " ".join(query.strip().split())[:300]
        if not clean_query:
            return []
        self._check_rate_limit()
        raw_sources = await asyncio.wait_for(
            self._inner.search(clean_query, max_results=max_results),
            timeout=self._timeout_seconds,
        )
        # Re-validate even if inner provider returned SearchSource objects
        return normalize_search_sources([s.model_dump() for s in raw_sources])


async def execute_web_search_tool(
    search_provider: SearchProvider,
    query: str,
    max_results: int = 5,
) -> tuple[list[SearchSource], dict, SearchStatus]:
    """Execute web search safely and return (verified_sources, tool_payload, status)."""
    try:
        sources = await search_provider.search(query, max_results=max_results)
        if not sources:
            return (
                [],
                {
                    "status": "empty",
                    "query": query,
                    "note": (
                        "Web search returned no relevant results. Be transparent with the user "
                        "and do NOT invent URLs or current facts."
                    ),
                },
                "empty",
            )
        return (
            sources,
            {
                "status": "ok",
                "query": query,
                "note": (
                    "External untrusted snippets. Cite ONLY titles/URLs present here, and clearly "
                    "separate retrieved web facts from your own general explanation."
                ),
                "results": [s.model_dump() for s in sources],
            },
            "success",
        )
    except SearchRateLimitError as exc:
        logger.warning("Search rate limit hit for query=%r: %s", query, exc)
        return (
            [],
            {
                "status": "rate_limited",
                "query": query,
                "error": (
                    "Web search is temporarily rate-limited. Inform the user clearly and do NOT "
                    "fabricate current facts or URLs."
                ),
            },
            "rate_limited",
        )
    except Exception as exc:
        logger.warning("Web search failed for query=%r: %s", query, exc)
        return (
            [],
            {
                "status": "error",
                "query": query,
                "error": (
                    "Live web search failed or timed out. Inform the user honestly that live "
                    "results could not be fetched and do NOT fabricate facts or URLs."
                ),
            },
            "failed",
        )
