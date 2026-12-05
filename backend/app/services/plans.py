"""Authoritative VaaniFlow AI plan definitions, INR pricing, and quota helpers."""

from app.config import Settings
from app.models.schemas import (
    BillingCycle,
    PlanCatalogItem,
    PlanComparisonRow,
    UserPlan,
    UserProfile,
)


PAID_PLAN_PRICES_INR: dict[str, dict[BillingCycle, int]] = {
    "pro": {
        "monthly": 299,
        "yearly": 2870,  # ~20% discount off Rs 3,588/yr (Rs 239/mo)
    },
    "ultra": {
        "monthly": 699,
        "yearly": 6690,  # ~20% discount off Rs 8,388/yr (Rs 558/mo)
    },
}

RAZORPAY_INTEGRATION_REQUIREMENTS: list[str] = [
    "Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in backend/.env from your Razorpay Dashboard (UPI, Cards, NetBanking supported).",
    "Set RAZORPAY_WEBHOOK_SECRET in backend/.env and point Razorpay webhooks to POST /api/billing/webhook/razorpay for renewal & failure events.",
    "Frontend initializes Razorpay Standard Checkout with the backend-signed order_id and unlocks paid plans only after HMAC-SHA256 verification succeeds on POST /api/billing/checkout/verify.",
]


def is_owner_email(settings: Settings, email: str | None) -> bool:
    """Strictly compare authenticated user email against server-side OWNER_EMAIL."""
    owner = settings.owner_email.strip().lower()
    if not owner or not email:
        return False
    return email.strip().lower() == owner


def enrich_user_profile(settings: Settings, user: UserProfile) -> UserProfile:
    """Apply server-authoritative Creator role and privileges solely from OWNER_EMAIL."""
    if is_owner_email(settings, user.email):
        return user.model_copy(
            update={
                "role": "creator",
                "plan": "creator",
                "is_creator": True,
            }
        )
    safe_plan: UserPlan = normalize_plan_name(user.plan)
    return user.model_copy(
        update={
            "role": "user",
            "plan": safe_plan,
            "is_creator": False,
        }
    )


def normalize_plan_name(raw_plan: str | None, allow_creator: bool = False) -> UserPlan:
    if allow_creator and raw_plan == "creator":
        return "creator"
    if raw_plan == "ultra":
        return "ultra"
    if raw_plan in ("pro", "premium"):
        return "pro"
    return "free"


def get_plan_limits(settings: Settings, plan: str | None) -> tuple[int, int]:
    """Return (daily_chat_limit, daily_image_limit) for the given user plan."""
    if plan == "creator":
        return 999999, 999999
    normalized = normalize_plan_name(plan)
    if normalized == "ultra":
        return settings.ultra_daily_chat_limit, settings.ultra_daily_image_limit
    if normalized == "pro":
        return settings.pro_daily_chat_limit, settings.pro_daily_image_limit
    return settings.free_daily_chat_limit, settings.free_daily_image_limit


def get_authoritative_amount_paise(plan: str, billing_cycle: BillingCycle) -> int:
    """Authoritative INR amount in paise computed solely on the backend."""
    normalized = normalize_plan_name(plan)
    if normalized not in PAID_PLAN_PRICES_INR:
        raise ValueError(f"Unsupported paid plan: {plan}")
    inr = PAID_PLAN_PRICES_INR[normalized][billing_cycle]
    return inr * 100


def build_plans_catalog(settings: Settings) -> tuple[list[PlanCatalogItem], list[PlanComparisonRow]]:
    plans = [
        PlanCatalogItem(
            id="free",
            name="Free",
            tagline="Start talking & exploring essential multilingual AI",
            recommended=False,
            monthly_price_inr=0,
            yearly_price_inr=0,
            yearly_discount_percent=0,
            daily_chat_limit=settings.free_daily_chat_limit,
            daily_image_limit=settings.free_daily_image_limit,
            features=[
                "₹0/month forever",
                f"Up to {settings.free_daily_chat_limit} AI chat messages / day (Guest: {settings.guest_max_turns} total)",
                "Basic voice assistant (EN · HI · MR)",
                f"Limited AI image generation ({settings.free_daily_image_limit} / day)",
                "Instant Guest access supported",
            ],
            cta_label="Continue Free",
        ),
        PlanCatalogItem(
            id="pro",
            name="Pro",
            tagline="Daily productivity, memory & studio visuals",
            recommended=True,
            monthly_price_inr=PAID_PLAN_PRICES_INR["pro"]["monthly"],
            yearly_price_inr=PAID_PLAN_PRICES_INR["pro"]["yearly"],
            yearly_discount_percent=20,
            daily_chat_limit=settings.pro_daily_chat_limit,
            daily_image_limit=settings.pro_daily_image_limit,
            features=[
                "Higher AI usage limits (250 messages / day)",
                "Advanced voice interactions & smart insights",
                f"More AI image generations ({settings.pro_daily_image_limit} / day)",
                "Saved conversations & opt-in personalization",
                "Indian UPI, Cards & NetBanking via Razorpay",
            ],
            cta_label="Choose Pro",
        ),
        PlanCatalogItem(
            id="ultra",
            name="Ultra",
            tagline="Maximum speed, studio power & priority compute",
            recommended=False,
            monthly_price_inr=PAID_PLAN_PRICES_INR["ultra"]["monthly"],
            yearly_price_inr=PAID_PLAN_PRICES_INR["ultra"]["yearly"],
            yearly_discount_percent=20,
            daily_chat_limit=settings.ultra_daily_chat_limit,
            daily_image_limit=settings.ultra_daily_image_limit,
            features=[
                "Highest available usage limits (1,500+ messages / day)",
                f"Advanced AI image tools & variations ({settings.ultra_daily_image_limit} / day)",
                "Priority processing lane during peak hours",
                "Extended voice features & deep research synthesis",
                "Priority billing & cancellation control anytime",
            ],
            cta_label="Choose Ultra",
        ),
        PlanCatalogItem(
            id="creator",
            name="Creator Edition",
            tagline="Reserved for the platform owner",
            recommended=False,
            is_creator_edition=True,
            monthly_price_inr=0,
            yearly_price_inr=0,
            yearly_discount_percent=0,
            daily_chat_limit=999999,
            daily_image_limit=999999,
            features=[
                "₹0 — Lifetime",
                "All Features Unlocked",
                "Reserved for the platform owner",
                "Unlimited AI conversations, voice & visual studio",
                "Full Admin Dashboard, user & usage-limit controls",
            ],
            cta_label="Reserved for Owner",
        ),
    ]

    comparison = [
        PlanComparisonRow(
            feature="AI Chat & Voice Turns / Day",
            free=f"{settings.free_daily_chat_limit} / day (Guest: {settings.guest_max_turns} total)",
            pro=f"{settings.pro_daily_chat_limit} / day",
            ultra=f"{settings.ultra_daily_chat_limit}+ (Highest)",
        ),
        PlanComparisonRow(
            feature="AI Image Generation",
            free=f"{settings.free_daily_image_limit} / day (Signed-in)",
            pro=f"{settings.pro_daily_image_limit} / day",
            ultra=f"{settings.ultra_daily_image_limit} / day + Advanced tools",
        ),
        PlanComparisonRow(
            feature="Voice Assistant",
            free="Basic multilingual voice",
            pro="Advanced interactive voice",
            ultra="Extended voice & priority TTS",
        ),
        PlanComparisonRow(
            feature="Saved History & Memory",
            free="Saved for signed-in Free",
            pro="Full history & personalization",
            ultra="Full history, memory & deep research",
        ),
        PlanComparisonRow(
            feature="Processing Priority",
            free="Standard queue",
            pro="Fast standard lane",
            ultra="Priority low-latency lane",
        ),
        PlanComparisonRow(
            feature="Guest Mode Access",
            free="Included (5 turns limit)",
            pro="Signed-in account",
            ultra="Signed-in account",
        ),
    ]
    return plans, comparison
