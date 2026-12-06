"""Cryptographic helpers for password hashing, session tokens, challenges, and actor resolution."""

import base64
from dataclasses import dataclass
import hashlib
import hmac
import json
import re
import secrets
import time
from typing import Optional
from fastapi import HTTPException, Request

from app.models.schemas import AuthResponse, UserProfile
from app.services.plans import enrich_user_profile

GUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,80}$")
VERCEL_PREVIEW_ORIGIN_RE = re.compile(r"^https://vaani-flow[a-z0-9-]*\.vercel\.app$")

# Bounded single-use stores for CSRF OAuth state nonces and short-lived handoff codes
_USED_OAUTH_NONCES: dict[str, float] = {}
_OAUTH_HANDOFF_CODES: dict[str, tuple[float, AuthResponse]] = {}


@dataclass
class ActorContext:
    """Resolved caller identity (authenticated user, guest session, or anonymous API client)."""

    user: Optional[UserProfile] = None
    is_guest: bool = False
    guest_id: Optional[str] = None

    @property
    def user_id(self) -> Optional[str]:
        return self.user.id if self.user else None

    @property
    def is_creator(self) -> bool:
        return bool(self.user and self.user.role == "creator")


def hash_password(password: str) -> str:
    """Hash a user password using stdlib scrypt with a random 16-byte salt."""
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=2**14,
        r=8,
        p=1,
        dklen=32,
    )
    return f"scrypt${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: Optional[str]) -> bool:
    """Constant-time password verification against a stored scrypt hash."""
    if not stored_hash or not stored_hash.startswith("scrypt$"):
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3:
        return False
    try:
        salt = bytes.fromhex(parts[1])
        expected = bytes.fromhex(parts[2])
    except ValueError:
        return False
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=2**14,
        r=8,
        p=1,
        dklen=32,
    )
    return hmac.compare_digest(derived, expected)


def hash_token(raw_token: str) -> str:
    """SHA-256 digest of a bearer session or reset code for safe SQLite lookup."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_human_challenge(secret: str) -> tuple[str, str, str]:
    """Generate a lightweight signed arithmetic human check (challenge_id, question, token)."""
    a = secrets.randbelow(8) + 2
    b = secrets.randbelow(7) + 1
    expected = str(a + b)
    challenge_id = secrets.token_hex(8)
    expires_at = int(time.time()) + 600
    msg = f"{challenge_id}:{expected}:{expires_at}".encode("utf-8")
    sig = hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    token = f"{expires_at}.{sig}"
    return challenge_id, f"What is {a} + {b}?", token


def verify_human_challenge(
    secret: str,
    challenge_id: str,
    answer: str,
    token: str,
) -> bool:
    """Verify signed optional human challenge answer cleanly."""
    if not challenge_id or not answer or not token or "." not in token:
        return False
    exp_str, provided_sig = token.split(".", 1)
    try:
        expires_at = int(exp_str)
    except ValueError:
        return False
    if time.time() > expires_at:
        return False
    cleaned_answer = answer.strip()
    msg = f"{challenge_id}:{cleaned_answer}:{expires_at}".encode("utf-8")
    expected_sig = hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return hmac.compare_digest(provided_sig, expected_sig)


def _prune_oauth_caches(now: float) -> None:
    if len(_USED_OAUTH_NONCES) > 2000:
        stale_nonces = [k for k, exp in _USED_OAUTH_NONCES.items() if exp <= now]
        for k in stale_nonces:
            _USED_OAUTH_NONCES.pop(k, None)
    stale_codes = [k for k, (exp, _) in _OAUTH_HANDOFF_CODES.items() if exp <= now]
    for k in stale_codes:
        _OAUTH_HANDOFF_CODES.pop(k, None)


def is_allowed_frontend_origin(origin: str, cors_origins: list[str]) -> bool:
    """Validate callback redirect origin to prevent open-redirect vulnerabilities."""
    clean = (origin or "").strip().rstrip("/")
    if not clean:
        return False
    if clean.startswith("http://localhost:") or clean.startswith("http://127.0.0.1:"):
        return True
    if clean in ("http://localhost", "http://127.0.0.1"):
        return True
    if clean in {o.strip().rstrip("/") for o in cors_origins}:
        return True
    return bool(VERCEL_PREVIEW_ORIGIN_RE.match(clean))


def create_oauth_state(secret: str, frontend_origin: str) -> str:
    """Create a short-lived HMAC-signed CSRF state payload binding the frontend origin."""
    payload = {
        "nonce": secrets.token_urlsafe(16),
        "origin": frontend_origin.strip().rstrip("/"),
        "exp": int(time.time()) + 600,
    }
    raw_b64 = base64.urlsafe_b64encode(
        json.dumps(payload, separators=(",", ":")).encode("utf-8")
    ).decode("ascii")
    sig = hmac.new(secret.encode("utf-8"), raw_b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{raw_b64}.{sig}"


def verify_and_consume_oauth_state(
    secret: str,
    state: str,
    cors_origins: list[str],
    consume: bool = True,
) -> Optional[str]:
    """Verify HMAC signature, expiration, single-use nonce, and safe redirect origin."""
    if not state or "." not in state:
        return None
    raw_b64, provided_sig = state.split(".", 1)
    expected_sig = hmac.new(
        secret.encode("utf-8"), raw_b64.encode("ascii"), hashlib.sha256
    ).hexdigest()
    if not hmac.compare_digest(provided_sig, expected_sig):
        return None
    try:
        decoded = json.loads(base64.urlsafe_b64decode(raw_b64.encode("ascii")).decode("utf-8"))
        nonce = str(decoded.get("nonce") or "")
        origin = str(decoded.get("origin") or "").strip().rstrip("/")
        exp = int(decoded.get("exp") or 0)
    except Exception:
        return None

    now = time.time()
    _prune_oauth_caches(now)
    if not nonce or now > exp or nonce in _USED_OAUTH_NONCES:
        return None
    if not is_allowed_frontend_origin(origin, cors_origins):
        return None
    if consume:
        _USED_OAUTH_NONCES[nonce] = float(exp)
    return origin


def issue_oauth_handoff_code(auth_response: AuthResponse) -> str:
    """Store authenticated session briefly behind a single-use opaque handoff code."""
    now = time.time()
    _prune_oauth_caches(now)
    code = secrets.token_urlsafe(32)
    _OAUTH_HANDOFF_CODES[code] = (now + 120.0, auth_response)
    return code


def consume_oauth_handoff_code(code: str) -> Optional[AuthResponse]:
    """Redeem single-use handoff code for the user session + profile."""
    now = time.time()
    _prune_oauth_caches(now)
    entry = _OAUTH_HANDOFF_CODES.pop(code.strip(), None)
    if entry is None:
        return None
    exp, auth_response = entry
    if now > exp:
        return None
    return auth_response


async def resolve_actor_from_request(
    request: Request,
    require_user: bool = False,
) -> ActorContext:
    """Extract authenticated UserProfile from Bearer header or Guest context from X-Guest-Session."""
    auth_header = (request.headers.get("authorization") or "").strip()
    if auth_header.lower().startswith("bearer "):
        raw_token = auth_header[7:].strip()
        repo = getattr(request.app.state, "repo", None)
        if not raw_token or repo is None:
            raise HTTPException(status_code=401, detail="Invalid authentication session.")
        user = await repo.get_user_by_session_token(hash_token(raw_token))
        if user is None:
            raise HTTPException(
                status_code=401,
                detail="Your session has expired. Please sign in again.",
            )
        settings = getattr(request.app.state, "settings", None)
        if settings is not None:
            user = enrich_user_profile(settings, user)
        return ActorContext(user=user, is_guest=False, guest_id=None)

    if require_user:
        raise HTTPException(
            status_code=401,
            detail="Please sign in to access your VaaniFlow account.",
        )

    guest_header = (request.headers.get("x-guest-session") or "").strip()
    if guest_header and GUEST_ID_RE.match(guest_header):
        return ActorContext(user=None, is_guest=True, guest_id=guest_header)

    return ActorContext(user=None, is_guest=False, guest_id=None)


async def require_creator(request: Request) -> ActorContext:
    """Strict server-side RBAC check allowing access only to verified OWNER_EMAIL creator."""
    actor = await resolve_actor_from_request(request, require_user=True)
    if not actor.is_creator:
        raise HTTPException(
            status_code=403,
            detail="Creator administrator privileges are required for this action.",
        )
    return actor
