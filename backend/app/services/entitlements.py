"""Centralized backend entitlement resolver enforcing Free, Guest, Pro, Ultra, expiry & Creator privileges."""

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Optional
from fastapi import HTTPException

from app.config import Settings
from app.models.schemas import BillingCycle, MembershipType, SubscriptionStatus, UserPlan, UserProfile
from app.services.auth_utils import ActorContext
from app.services.plans import get_plan_limits, is_owner_email, normalize_plan_name


@dataclass
class EntitlementState:
    """Authoritative server-resolved user/guest capabilities & daily usage quotas."""

    effective_plan: UserPlan
    subscription_status: SubscriptionStatus
    membership_type: MembershipType
    billing_cycle: BillingCycle
    is_creator: bool
    is_guest: bool
    cancel_at_period_end: bool
    current_period_start: Optional[str]
    current_period_end: Optional[str]
    usage_date: str
    chat_used: int
    chat_limit: int
    image_used: int
    image_limit: int
    guest_turns_used: int = 0
    guest_turns_limit: int = 5


def _is_expired(period_end_iso: Optional[str], now_utc: datetime) -> bool:
    if not period_end_iso:
        return False
    try:
        raw = period_end_iso.strip()
        if raw.endswith("Z"):
            raw = raw[:-1] + "+00:00"
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt <= now_utc
    except ValueError:
        return False


async def resolve_entitlements(
    settings: Settings,
    repo,
    actor: Optional[ActorContext] = None,
    user_id: Optional[str] = None,
) -> EntitlementState:
    """Resolve current effective plan, enforcing Creator RBAC, Guest cap, status, and expiry."""
    now_dt = datetime.now(timezone.utc)
    today_str = now_dt.strftime("%Y-%m-%d")

    user: Optional[UserProfile] = actor.user if actor else None
    is_guest = bool(actor and actor.is_guest and actor.guest_id)

    if user is None and user_id:
        identity = await repo.get_user_identity_by_id(user_id)
        if identity is not None:
            user = UserProfile(
                id=identity["id"],
                name="",
                email=identity["email"],
                plan=identity["plan"],
                created_at=today_str,
            )

    if user is not None and is_owner_email(settings, user.email):
        usage_date, chat_used, img_used = await repo.get_user_daily_usage(user.id)
        return EntitlementState(
            effective_plan="creator",
            subscription_status="active",
            membership_type="lifetime",
            billing_cycle="lifetime",
            is_creator=True,
            is_guest=False,
            cancel_at_period_end=False,
            current_period_start=user.created_at,
            current_period_end=None,
            usage_date=usage_date,
            chat_used=chat_used,
            chat_limit=999999,
            image_used=img_used,
            image_limit=999999,
        )

    if is_guest and actor and actor.guest_id:
        guest_used = await repo.get_guest_turns(actor.guest_id)
        return EntitlementState(
            effective_plan="free",
            subscription_status="active",
            membership_type="free",
            billing_cycle="monthly",
            is_creator=False,
            is_guest=True,
            cancel_at_period_end=False,
            current_period_start=None,
            current_period_end=None,
            usage_date=today_str,
            chat_used=guest_used,
            chat_limit=settings.guest_max_turns,
            image_used=0,
            image_limit=0,
            guest_turns_used=guest_used,
            guest_turns_limit=settings.guest_max_turns,
        )

    if user is None:
        # Anonymous test/internal callers without auth or guest headers default cleanly
        free_chat, free_img = get_plan_limits(settings, "free")
        return EntitlementState(
            effective_plan="free",
            subscription_status="active",
            membership_type="free",
            billing_cycle="monthly",
            is_creator=False,
            is_guest=False,
            cancel_at_period_end=False,
            current_period_start=None,
            current_period_end=None,
            usage_date=today_str,
            chat_used=0,
            chat_limit=free_chat,
            image_used=0,
            image_limit=free_img,
        )

    usage_date, chat_used, img_used = await repo.get_user_daily_usage(user.id)
    sub_row = await repo.get_subscription_row(user.id)

    plan = normalize_plan_name(user.plan)
    cycle: BillingCycle = "monthly"
    status: SubscriptionStatus = "active"
    cancel_at_end = False
    period_start: Optional[str] = None
    period_end: Optional[str] = None

    if sub_row:
        plan = normalize_plan_name(sub_row.get("plan") or plan)
        cycle = "yearly" if sub_row.get("billing_cycle") == "yearly" else "monthly"
        raw_status = str(sub_row.get("status") or "active")
        if raw_status in ("active", "canceled", "expired", "halted", "past_due", "inactive"):
            status = raw_status  # type: ignore[assignment]
        cancel_at_end = bool(sub_row.get("cancel_at_period_end"))
        period_start = sub_row.get("current_period_start")
        period_end = sub_row.get("current_period_end")

    # Enforce plan expiry & non-active statuses server-side
    if plan in ("pro", "ultra"):
        if _is_expired(period_end, now_dt):
            status = "expired"
            plan = "free"
            cancel_at_end = False
            await repo.upsert_subscription(
                user_id=user.id,
                plan="free",
                billing_cycle=cycle,
                status="expired",
                cancel_at_period_end=False,
                current_period_start=period_start,
                current_period_end=period_end,
            )
        elif status in ("halted", "past_due", "expired", "inactive"):
            plan = "free"

    chat_limit, img_limit = get_plan_limits(settings, plan)
    membership_type: MembershipType = (
        "prepaid_fixed" if plan in ("pro", "ultra") else "free"
    )

    return EntitlementState(
        effective_plan=plan,
        subscription_status=status,
        membership_type=membership_type,
        billing_cycle=cycle,
        is_creator=False,
        is_guest=False,
        cancel_at_period_end=cancel_at_end,
        current_period_start=period_start,
        current_period_end=period_end,
        usage_date=usage_date,
        chat_used=chat_used,
        chat_limit=chat_limit,
        image_used=img_used,
        image_limit=img_limit,
    )


async def enforce_chat_entitlement(
    settings: Settings,
    repo,
    actor: ActorContext,
) -> EntitlementState:
    """Enforce Guest turn limit or signed-in daily message quota using authoritative backend state."""
    ent = await resolve_entitlements(settings, repo, actor=actor)
    if ent.is_creator:
        return ent
    if ent.is_guest:
        if ent.guest_turns_used >= ent.guest_turns_limit:
            raise HTTPException(
                status_code=403,
                detail=(
                    f"Guest preview limit ({ent.guest_turns_limit} conversations/turns) reached. "
                    "Sign in or create a free account for higher limits, saved history, and AI visuals."
                ),
            )
        return ent

    if actor.user is not None and ent.chat_used >= ent.chat_limit:
        raise HTTPException(
            status_code=429,
            detail=(
                f"Daily chat limit ({ent.chat_limit} turns/day) reached on your {ent.effective_plan.title()} plan. "
                "Upgrade to Pro or Ultra in Plans for higher usage limits."
            ),
        )
    return ent


async def enforce_image_entitlement(
    settings: Settings,
    repo,
    actor: Optional[ActorContext] = None,
    user_id: Optional[str] = None,
) -> tuple[bool, Optional[str], EntitlementState]:
    """Check & return (allowed, error_detail, entitlements) for AI image generation."""
    ent = await resolve_entitlements(settings, repo, actor=actor, user_id=user_id)
    if ent.is_creator:
        return True, None, ent
    if ent.is_guest:
        return (
            False,
            "Sign in or create a free account to generate AI images.",
            ent,
        )
    if (actor and actor.user is not None) or user_id:
        if ent.image_used >= ent.image_limit:
            return (
                False,
                f"Daily AI image limit ({ent.image_limit}/day) reached on your {ent.effective_plan.title()} plan. Upgrade to Pro or Ultra in Plans for higher AI image generation limits.",
                ent,
            )
    return True, None, ent
