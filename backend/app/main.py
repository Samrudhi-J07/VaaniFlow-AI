"""FastAPI application entry point for VaaniFlow AI."""

from collections import defaultdict, deque
from contextlib import asynccontextmanager
import logging
import time
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.admin import router as admin_router
from app.api.auth import router as auth_router
from app.api.billing import router as billing_router
from app.api.conversations import router as conversations_router
from app.api.health import router as health_router
from app.api.images import router as images_router
from app.api.memory import router as memory_router
from app.api.voice import router as voice_router
from app.config import Settings, get_settings
from app.db.database import init_db
from app.db.repository import ConversationRepository
from app.providers.factory import build_providers
from app.services.auth_utils import hash_password
from app.services.orchestrator import TurnOrchestrator

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("vaaniflow")


class SimpleRateLimiter:
    """Lightweight sliding-window per-IP rate limiter for turn endpoints."""

    def __init__(self, max_requests: int, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str) -> bool:
        if self.max_requests <= 0:
            return True
        now = time.monotonic()
        if len(self._hits) > 1000:
            stale = [
                k for k, q in self._hits.items() if not q or now - q[-1] > self.window_seconds
            ]
            for k in stale:
                self._hits.pop(k, None)
        bucket = self._hits[key]
        while bucket and now - bucket[0] > self.window_seconds:
            bucket.popleft()
        if len(bucket) >= self.max_requests:
            return False
        bucket.append(now)
        return True


def create_app(custom_settings: Settings | None = None) -> FastAPI:
    """Create and configure the FastAPI application."""
    settings = custom_settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        await init_db(settings.sqlite_db_path)
        repo = ConversationRepository(settings.sqlite_db_path)
        saved_limits = await repo.load_runtime_limits()
        for field in (
            "guest_max_turns",
            "free_daily_chat_limit",
            "free_daily_image_limit",
            "pro_daily_chat_limit",
            "pro_daily_image_limit",
            "ultra_daily_chat_limit",
            "ultra_daily_image_limit",
        ):
            if field in saved_limits:
                setattr(settings, field, int(saved_limits[field]))
        if settings.owner_email.strip() and settings.owner_bootstrap_password.strip():
            existing_owner = await repo.get_user_by_email(settings.owner_email)
            if existing_owner is None:
                await repo.create_user(
                    name=settings.owner_name.strip() or "VaaniFlow Creator",
                    email=settings.owner_email,
                    password_hash=hash_password(settings.owner_bootstrap_password),
                    provider="email",
                    plan="creator",
                )
        app.state.settings = settings
        app.state.repo = repo
        app.state.rate_limiter = SimpleRateLimiter(settings.rate_limit_per_minute)

        if not hasattr(app.state, "providers") or app.state.providers is None:
            try:
                bundle = build_providers(settings)
                app.state.providers = bundle
                app.state.orchestrator = TurnOrchestrator(
                    settings=settings,
                    repo=repo,
                    stt=bundle.stt,
                    llm=bundle.llm,
                    tts=bundle.tts,
                    search=bundle.search,
                    image=bundle.image,
                )
                logger.info(
                    "VaaniFlow ready (stt=%s, llm=%s, tts=%s, search=%s)",
                    bundle.stt.name,
                    bundle.llm.name,
                    bundle.tts.name if bundle.tts else "none",
                    bundle.search.name if bundle.search else "none",
                )
            except ValueError as exc:
                app.state.providers = None
                app.state.orchestrator = None
                logger.warning("Providers not initialized yet: %s", exc)
        yield

    app = FastAPI(
        title="VaaniFlow AI API",
        version="1.0.0",
        description="Universal multilingual voice-first AI assistant backend.",
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.providers = None
    app.state.orchestrator = None

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_origin_regex=r"^https://vaani-flow[a-z0-9-]*\.vercel\.app$",
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Accept", "Authorization", "X-Guest-Session"],
        expose_headers=["Content-Disposition"],
    )

    @app.middleware("http")
    async def security_and_rate_limit(request: Request, call_next):
        if request.url.path in (
            "/api/voice/turn",
            "/api/voice/transcribe",
            "/api/chat/turn",
            "/api/chat/stream",
            "/api/images/generate",
            "/api/auth/register",
            "/api/auth/login",
            "/api/auth/forgot-password",
        ):
            limiter: SimpleRateLimiter | None = getattr(
                request.app.state, "rate_limiter", None
            )
            client_ip = request.client.host if request.client else "unknown"
            if limiter and not limiter.allow(client_ip):
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Too many requests. Please slow down briefly."},
                )
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(admin_router)
    app.include_router(billing_router)
    app.include_router(conversations_router)
    app.include_router(images_router)
    app.include_router(memory_router)
    app.include_router(voice_router)
    return app


app = create_app()
