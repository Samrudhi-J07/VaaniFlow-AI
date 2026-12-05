"""Health and provider diagnostics endpoint."""

from fastapi import APIRouter, Request

from app.models.schemas import HealthResponse

router = APIRouter(tags=["health"])


@router.get("/api/health", response_model=HealthResponse)
async def health_check(request: Request) -> HealthResponse:
    settings = request.app.state.settings
    bundle = getattr(request.app.state, "providers", None)
    return HealthResponse(
        status="ok",
        providers={
            "stt": bundle.stt.name if bundle else settings.stt_provider,
            "llm": bundle.llm.name if bundle else settings.llm_provider,
            "tts": bundle.tts.name if (bundle and bundle.tts) else "none",
            "search": bundle.search.name if (bundle and bundle.search) else "none",
            "image": bundle.image.name if (bundle and bundle.image) else "none",
        },
        configured_keys={
            "gemini": bool(settings.gemini_api_key),
            "groq": bool(settings.groq_api_key),
            "tavily": bool(settings.tavily_api_key),
            "openai_compat": bool(settings.openai_compat_api_key),
        },
    )
