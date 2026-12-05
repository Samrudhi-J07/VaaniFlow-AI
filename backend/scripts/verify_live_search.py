"""Live verification script for the web search adapter and LLM search routing."""

import asyncio
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import Settings
from app.providers.factory import build_providers
from app.providers.search.ddg_search import DuckDuckGoSearchProvider
from app.providers.search.tavily_search import TavilySearchProvider
from app.providers.search.utils import GuardedSearchProvider


async def main() -> int:
    settings = Settings()
    search_provider = GuardedSearchProvider(
        TavilySearchProvider(settings.tavily_api_key)
        if settings.tavily_api_key
        else DuckDuckGoSearchProvider(),
        max_per_minute=settings.search_rate_limit_per_minute,
        timeout_seconds=settings.search_timeout_seconds,
    )

    print(f"Testing live search provider: {search_provider.name}")
    results = await search_provider.search("latest AI research news", max_results=3)
    print(f"Retrieved {len(results)} live results:")
    for idx, src in enumerate(results, 1):
        print(f"  [{idx}] {src.title} -> {src.url}")

    if settings.gemini_api_key:
        bundle = build_providers(settings)
        print(f"\nTesting live LLM search routing ({bundle.llm.name})...")
        live_res = await bundle.llm.generate_reply(
            user_message="What is the latest news in artificial intelligence today?",
            history=[],
            preferred_language="en",
            search_provider=bundle.search,
        )
        print(
            f"Time-sensitive query -> used_web_search={live_res.used_web_search}, "
            f"status={live_res.search_status}, sources={len(live_res.sources)}"
        )
        print(f"Reply: {live_res.reply_text}\n")

        stable_res = await bundle.llm.generate_reply(
            user_message="Explain the Pythagorean theorem in 2 sentences.",
            history=[],
            preferred_language="en",
            search_provider=bundle.search,
        )
        print(
            f"Stable query -> used_web_search={stable_res.used_web_search}, "
            f"status={stable_res.search_status}, sources={len(stable_res.sources)}"
        )
        print(f"Reply: {stable_res.reply_text}")
    else:
        print(
            "\nSkipping live LLM routing check because GEMINI_API_KEY is not set in backend/.env."
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
