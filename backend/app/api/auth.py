"""Authentication, Google sign-in, password reset, human challenge, and guest-tier endpoints."""

from datetime import datetime, timedelta, timezone
import logging
import secrets
from typing import Optional
from fastapi import APIRouter, HTTPException, Request
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token

from app.config import Settings
from app.models.schemas import (
    AuthConfigResponse,
    AuthResponse,
    ForgotPasswordRequest,
    GoogleAuthRequest,
    GuestStatusResponse,
    HumanChallengeResponse,
    LoginRequest,
    PlanUpdateRequest,
    RegisterRequest,
    ResetPasswordRequest,
    UserProfile,
)
from app.services.auth_utils import (
    GUEST_ID_RE,
    create_human_challenge,
    hash_password,
    hash_token,
    resolve_actor_from_request,
    verify_human_challenge,
    verify_password,
)
from app.services.plans import enrich_user_profile

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth", tags=["auth"])

SESSION_DAYS = 14


def _verify_optional_challenge(
    settings: Settings,
    challenge_id: Optional[str],
    challenge_answer: Optional[str],
    challenge_token: Optional[str],
) -> None:
    if challenge_id is None and challenge_answer is None and challenge_token is None:
        return
    if not verify_human_challenge(
        settings.auth_secret,
        challenge_id or "",
        challenge_answer or "",
        challenge_token or "",
    ):
        raise HTTPException(
            status_code=400,
            detail="Human verification answer is incorrect or expired. Please try again.",
        )


@router.get("/config", response_model=AuthConfigResponse)
async def auth_config(request: Request) -> AuthConfigResponse:
    settings: Settings = request.app.state.settings
    return AuthConfigResponse(
        google_enabled=bool(settings.google_client_id.strip()),
        google_client_id=settings.google_client_id.strip(),
        guest_max_turns=settings.guest_max_turns,
    )


@router.get("/challenge", response_model=HumanChallengeResponse)
async def get_human_challenge(request: Request) -> HumanChallengeResponse:
    settings: Settings = request.app.state.settings
    cid, question, token = create_human_challenge(settings.auth_secret)
    return HumanChallengeResponse(
        challenge_id=cid,
        question=question,
        challenge_token=token,
    )


@router.post("/register", response_model=AuthResponse, status_code=201)
async def register_user(body: RegisterRequest, request: Request) -> AuthResponse:
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    _verify_optional_challenge(
        settings,
        body.challenge_id,
        body.challenge_answer,
        body.challenge_token,
    )

    existing = await repo.get_user_by_email(body.email)
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists. Please sign in.",
        )

    pw_hash = hash_password(body.password)
    user = await repo.create_user(
        name=body.name,
        email=body.email,
        password_hash=pw_hash,
        provider="email",
    )
    user = enrich_user_profile(settings, user)

    raw_token = secrets.token_urlsafe(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)).isoformat()
    await repo.create_session(hash_token(raw_token), user.id, expires_at)
    return AuthResponse(token=raw_token, user=user)


@router.post("/login", response_model=AuthResponse)
async def login_user(body: LoginRequest, request: Request) -> AuthResponse:
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    _verify_optional_challenge(
        settings,
        body.challenge_id,
        body.challenge_answer,
        body.challenge_token,
    )

    row = await repo.get_user_credentials_by_email(body.email)
    if row is None or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password.",
        )

    user = enrich_user_profile(
        settings,
        UserProfile(
            id=row["id"],
            name=row["name"],
            email=row["email"],
            provider=row["provider"],
            avatar_url=row["avatar_url"],
            plan=row["plan"],
            created_at=row["created_at"],
        ),
    )
    raw_token = secrets.token_urlsafe(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)).isoformat()
    await repo.create_session(hash_token(raw_token), user.id, expires_at)
    return AuthResponse(token=raw_token, user=user)


@router.post("/google", response_model=AuthResponse)
async def google_signin(body: GoogleAuthRequest, request: Request) -> AuthResponse:
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo
    client_id = settings.google_client_id.strip()

    if not client_id:
        raise HTTPException(
            status_code=503,
            detail=(
                "Google Sign-In is not configured on the server yet. "
                "Set GOOGLE_CLIENT_ID in backend/.env or sign in with Email + Password."
            ),
        )

    try:
        id_info = google_id_token.verify_oauth2_token(
            body.credential,
            google_requests.Request(),
            client_id,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=401,
            detail="Google credential verification failed.",
        ) from exc

    email = str(id_info.get("email") or "").strip().lower()
    if not email or not id_info.get("email_verified", False):
        raise HTTPException(
            status_code=401,
            detail="Verified Google email is required.",
        )

    name = str(id_info.get("name") or email.split("@")[0]).strip()[:80]
    avatar_url = str(id_info.get("picture") or "").strip() or None

    user = await repo.get_user_by_email(email)
    if user is None:
        user = await repo.create_user(
            name=name,
            email=email,
            password_hash=None,
            provider="google",
            avatar_url=avatar_url,
        )
    elif avatar_url and user.avatar_url != avatar_url:
        user = await repo.update_user_avatar(user.id, avatar_url) or user
    user = enrich_user_profile(settings, user)

    raw_token = secrets.token_urlsafe(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)).isoformat()
    await repo.create_session(hash_token(raw_token), user.id, expires_at)
    return AuthResponse(token=raw_token, user=user)


@router.post("/forgot-password")
async def forgot_password(body: ForgotPasswordRequest, request: Request) -> dict:
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo
    user = await repo.get_user_by_email(body.email)

    if user is None:
        return {
            "ok": True,
            "message": "If an account exists for that email, a reset code has been generated.",
        }

    code = f"{secrets.randbelow(900000) + 100000}"
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat()
    await repo.create_password_reset(body.email, hash_token(code), expires_at)
    logger.info("Password reset code generated for %s: %s", body.email, code)

    payload: dict = {
        "ok": True,
        "message": "Reset code generated cleanly (valid for 15 minutes).",
    }
    if settings.app_env == "development":
        payload["dev_reset_code"] = code
    return payload


@router.post("/reset-password")
async def reset_password(body: ResetPasswordRequest, request: Request) -> dict:
    repo = request.app.state.repo
    ok = await repo.verify_and_consume_password_reset(
        email=body.email,
        code_hash=hash_token(body.code.strip()),
        new_password_hash=hash_password(body.new_password),
    )
    if not ok:
        raise HTTPException(
            status_code=400,
            detail="Invalid or expired password reset code.",
        )
    return {"ok": True, "message": "Password updated. You can now sign in."}


@router.get("/me", response_model=UserProfile)
async def get_me(request: Request) -> UserProfile:
    actor = await resolve_actor_from_request(request, require_user=True)
    assert actor.user is not None
    return actor.user


@router.patch("/plan", response_model=UserProfile)
async def update_plan_preview(body: PlanUpdateRequest, request: Request) -> UserProfile:
    actor = await resolve_actor_from_request(request, require_user=True)
    assert actor.user is not None
    if actor.is_creator:
        return actor.user
    if body.plan != "free":
        raise HTTPException(
            status_code=402,
            detail=(
                "Upgrading to Pro or Ultra requires server-verified payment checkout via "
                "POST /api/billing/checkout/order."
            ),
        )
    repo = request.app.state.repo
    settings: Settings = request.app.state.settings
    updated = await repo.update_user_plan(actor.user.id, "free")
    if updated is None:
        raise HTTPException(status_code=404, detail="User not found.")
    return enrich_user_profile(settings, updated)


@router.post("/logout")
async def logout_user(request: Request) -> dict[str, bool]:
    auth_header = (request.headers.get("authorization") or "").strip()
    if auth_header.lower().startswith("bearer "):
        raw_token = auth_header[7:].strip()
        if raw_token:
            await request.app.state.repo.revoke_session(hash_token(raw_token))
    return {"ok": True}


@router.get("/guest", response_model=GuestStatusResponse)
async def get_guest_status(request: Request) -> GuestStatusResponse:
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo
    guest_header = (request.headers.get("x-guest-session") or "").strip()
    guest_id = (
        guest_header if GUEST_ID_RE.match(guest_header) else f"guest-{secrets.token_hex(8)}"
    )
    used = await repo.get_guest_turns(guest_id)
    remaining = max(0, settings.guest_max_turns - used)
    return GuestStatusResponse(
        guest_id=guest_id,
        turns_used=used,
        max_turns=settings.guest_max_turns,
        remaining_turns=remaining,
    )
