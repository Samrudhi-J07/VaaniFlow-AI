"""Authentication, Google sign-in, password reset, human challenge, and guest-tier endpoints."""

from datetime import datetime, timedelta, timezone
import logging
import secrets
from typing import Optional
from urllib.parse import urlencode
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import RedirectResponse
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
import httpx

from app.config import Settings
from app.models.schemas import (
    AuthConfigResponse,
    AuthResponse,
    ForgotPasswordRequest,
    GoogleAuthRequest,
    GoogleOAuthExchangeRequest,
    GoogleOAuthStartResponse,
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
    consume_oauth_handoff_code,
    create_human_challenge,
    create_oauth_state,
    hash_password,
    hash_token,
    is_allowed_frontend_origin,
    issue_oauth_handoff_code,
    resolve_actor_from_request,
    verify_and_consume_oauth_state,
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
    google_ready = bool(
        settings.google_client_id.strip()
        and settings.google_client_secret.strip()
        and settings.google_redirect_uri.strip()
    )
    return AuthConfigResponse(
        google_enabled=google_ready,
        google_client_id=settings.google_client_id.strip() if google_ready else "",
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


def _validate_google_oauth_config(settings: Settings) -> tuple[str, str, str]:
    """Validate that required Google OAuth environment variables are present and well-formed."""
    client_id = settings.google_client_id.strip()
    client_secret = settings.google_client_secret.strip()
    redirect_uri = settings.google_redirect_uri.strip()

    missing: list[str] = []
    if not client_id:
        missing.append("GOOGLE_CLIENT_ID")
    if not client_secret:
        missing.append("GOOGLE_CLIENT_SECRET")
    if not redirect_uri:
        missing.append("GOOGLE_REDIRECT_URI")

    if missing:
        raise HTTPException(
            status_code=503,
            detail=(
                f"Google Sign-In is not configured on this server yet. Missing in backend/.env: {', '.join(missing)}. "
                "Use Email/Password or Guest Mode meanwhile."
            ),
        )
    if not (redirect_uri.startswith("http://") or redirect_uri.startswith("https://")):
        raise HTTPException(
            status_code=503,
            detail="GOOGLE_REDIRECT_URI must be a full http:// or https:// callback URL.",
        )
    return client_id, client_secret, redirect_uri


def _verify_google_id_token_claims(
    raw_id_token: str, client_id: str
) -> tuple[str, str, Optional[str]]:
    """Verify Google JWT signature, issuer, audience, expiration, and verified email claim."""
    try:
        id_info = google_id_token.verify_oauth2_token(
            raw_id_token,
            google_requests.Request(),
            client_id,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=401,
            detail="Google credential verification failed or expired.",
        ) from exc

    issuer = str(id_info.get("iss") or "")
    if issuer not in ("accounts.google.com", "https://accounts.google.com"):
        raise HTTPException(status_code=401, detail="Invalid Google token issuer.")

    email = str(id_info.get("email") or "").strip().lower()
    if not email or not id_info.get("email_verified", False):
        raise HTTPException(
            status_code=401,
            detail="A verified Google email address is required.",
        )

    name = str(id_info.get("name") or email.split("@")[0]).strip()[:80]
    avatar_url = str(id_info.get("picture") or "").strip() or None
    return email, name, avatar_url


async def _authenticate_or_create_google_user(
    settings: Settings,
    repo,
    email: str,
    name: str,
    avatar_url: Optional[str],
) -> AuthResponse:
    """Authenticate existing user by verified email or create a new Google account without duplicates."""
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


def _fallback_frontend_origin(settings: Settings) -> str:
    return (
        settings.cors_origin_list[0].rstrip("/")
        if settings.cors_origin_list
        else "http://127.0.0.1:5173"
    )


@router.get("/google/start", response_model=GoogleOAuthStartResponse)
async def google_oauth_start(
    request: Request,
    frontend_origin: Optional[str] = Query(default=None),
    challenge_id: Optional[str] = Query(default=None),
    challenge_answer: Optional[str] = Query(default=None),
    challenge_token: Optional[str] = Query(default=None),
) -> GoogleOAuthStartResponse:
    settings: Settings = request.app.state.settings
    _verify_optional_challenge(settings, challenge_id, challenge_answer, challenge_token)
    client_id, _, redirect_uri = _validate_google_oauth_config(settings)

    target_origin = (frontend_origin or "").strip().rstrip("/")
    if target_origin:
        if not is_allowed_frontend_origin(target_origin, settings.cors_origin_list):
            raise HTTPException(
                status_code=400,
                detail="Disallowed frontend redirect origin for OAuth.",
            )
    else:
        target_origin = _fallback_frontend_origin(settings)

    state = create_oauth_state(settings.auth_secret, target_origin)
    params = urlencode(
        {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "prompt": "select_account",
        }
    )
    return GoogleOAuthStartResponse(
        auth_url=f"https://accounts.google.com/o/oauth2/v2/auth?{params}"
    )


@router.get("/google/callback")
async def google_oauth_callback(
    request: Request,
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
) -> RedirectResponse:
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo
    fallback_origin = _fallback_frontend_origin(settings)

    verified_origin = verify_and_consume_oauth_state(
        settings.auth_secret,
        state or "",
        settings.cors_origin_list,
        consume=True,
    )
    if not verified_origin:
        err_qs = urlencode({"auth_error": "Invalid or expired Google authentication state. Please try again."})
        return RedirectResponse(url=f"{fallback_origin}/#{err_qs}", status_code=302)

    if error:
        reason = (
            "Google sign-in was cancelled."
            if error == "access_denied"
            else f"Google authentication failed ({error})."
        )
        err_qs = urlencode({"auth_error": reason})
        return RedirectResponse(url=f"{verified_origin}/#{err_qs}", status_code=302)

    if not code:
        err_qs = urlencode({"auth_error": "Missing authorization code from Google."})
        return RedirectResponse(url=f"{verified_origin}/#{err_qs}", status_code=302)

    try:
        client_id, client_secret, redirect_uri = _validate_google_oauth_config(settings)
    except HTTPException as exc:
        err_qs = urlencode({"auth_error": str(exc.detail)})
        return RedirectResponse(url=f"{verified_origin}/#{err_qs}", status_code=302)

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            token_resp = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "redirect_uri": redirect_uri,
                    "grant_type": "authorization_code",
                },
            )
    except httpx.HTTPError as exc:
        logger.warning("Google token endpoint network error: %s", exc)
        err_qs = urlencode({"auth_error": "Unable to reach Google authentication servers right now."})
        return RedirectResponse(url=f"{verified_origin}/#{err_qs}", status_code=302)

    if token_resp.status_code < 200 or token_resp.status_code >= 300:
        logger.warning("Google token exchange rejected with status=%s", token_resp.status_code)
        err_qs = urlencode({"auth_error": "Google authorization code exchange failed. Check Client ID, Secret & Redirect URI."})
        return RedirectResponse(url=f"{verified_origin}/#{err_qs}", status_code=302)

    raw_id_token = str(token_resp.json().get("id_token") or "")
    if not raw_id_token:
        err_qs = urlencode({"auth_error": "Google response did not include a verified ID token."})
        return RedirectResponse(url=f"{verified_origin}/#{err_qs}", status_code=302)

    try:
        email, name, avatar_url = _verify_google_id_token_claims(raw_id_token, client_id)
    except HTTPException as exc:
        err_qs = urlencode({"auth_error": str(exc.detail)})
        return RedirectResponse(url=f"{verified_origin}/#{err_qs}", status_code=302)

    auth_response = await _authenticate_or_create_google_user(
        settings=settings,
        repo=repo,
        email=email,
        name=name,
        avatar_url=avatar_url,
    )
    handoff_code = issue_oauth_handoff_code(auth_response)
    ok_qs = urlencode({"oauth_code": handoff_code})
    return RedirectResponse(url=f"{verified_origin}/#{ok_qs}", status_code=302)


@router.post("/google/exchange", response_model=AuthResponse)
async def google_oauth_exchange(body: GoogleOAuthExchangeRequest) -> AuthResponse:
    auth_response = consume_oauth_handoff_code(body.code)
    if auth_response is None:
        raise HTTPException(
            status_code=400,
            detail="Google login session expired or was already used. Please sign in again.",
        )
    return auth_response


@router.post("/google", response_model=AuthResponse)
async def google_signin(body: GoogleAuthRequest, request: Request) -> AuthResponse:
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo
    _verify_optional_challenge(
        settings,
        body.challenge_id,
        body.challenge_answer,
        body.challenge_token,
    )
    client_id = settings.google_client_id.strip()

    if not client_id:
        raise HTTPException(
            status_code=503,
            detail=(
                "Google Sign-In is not configured on the server yet. "
                "Set GOOGLE_CLIENT_ID in backend/.env or sign in with Email + Password."
            ),
        )

    email, name, avatar_url = _verify_google_id_token_claims(body.credential, client_id)
    return await _authenticate_or_create_google_user(
        settings=settings,
        repo=repo,
        email=email,
        name=name,
        avatar_url=avatar_url,
    )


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
