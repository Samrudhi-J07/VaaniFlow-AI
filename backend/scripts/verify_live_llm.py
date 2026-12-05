"""Live integration check against the configured real LLM API (requires backend/.env)."""

import asyncio
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import Settings
from app.db.database import init_db
from app.db.repository import ConversationRepository
from app.providers.factory import build_providers
from app.services.orchestrator import TurnOrchestrator


async def main() -> int:
    settings = Settings()
    if not settings.gemini_api_key and not settings.openai_compat_api_key:
        print(
            "ERROR: No LLM API key found in backend/.env. Set GEMINI_API_KEY first.",
            file=sys.stderr,
        )
        return 1

    db_path = "live_verify.db"
    await init_db(db_path)
    repo = ConversationRepository(db_path)
    bundle = build_providers(settings)
    orchestrator = TurnOrchestrator(
        settings=settings,
        repo=repo,
        stt=bundle.stt,
        llm=bundle.llm,
        tts=None,
        search=bundle.search,
    )

    print(f"Using LLM provider={bundle.llm.name}, search={bundle.search.name if bundle.search else 'none'}")

    # 1. General knowledge (English)
    t1 = await orchestrator.handle_text_turn(
        message="Explain why the sky looks blue in 2 simple sentences.",
        preferred_language="en",
        include_audio=False,
    )
    print("\n[1] EN General Knowledge:", t1.reply_text)

    # 2. Follow-up in same conversation (code-switched Hindi)
    t2 = await orchestrator.handle_text_turn(
        message="Aur sunset ke time woh red kyun dikhta hai? Hinglish/Hindi mein batao.",
        conversation_id=t1.conversation_id,
        preferred_language="hi",
        include_audio=False,
    )
    print("\n[2] HI Follow-Up:", t2.reply_text)

    # 3. Marathi turn
    t3 = await orchestrator.handle_text_turn(
        message="कृत्रिम बुद्धिमत्ता (AI) म्हणजे काय हे एका उदाहरणासह मराठीत समजावून सांगा.",
        preferred_language="mr",
        include_audio=False,
    )
    print("\n[3] MR Explanation:", t3.reply_text)

    Path(db_path).unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
