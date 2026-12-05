"""India Razorpay billing, subscription lifecycle, plan catalog, and usage quota endpoints."""

from datetime import datetime, timezone
import hashlib
import hmac
import json
import logging
import uuid
from fastapi import APIRouter, HTTPException, Request
import httpx

from app.config import Settings
from app.models.schemas import (
    BillingCycle,
    CheckoutOrderRequest,
    CheckoutOrderResponse,
    CheckoutVerifyRequest,
    PlansCatalogResponse,
    SubscriptionCancelRequest,
    SubscriptionOverviewResponse,
    UsageQuotaSummary,
)
from app.services.auth_utils import resolve_actor_from_request
from app.services.plans import (
    RAZORPAY_INTEGRATION_REQUIREMENTS,
    build_plans_catalog,
    get_authoritative_amount_paise,
    get_plan_limits,
    is_owner_email,
    normalize_plan_name,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/billing", tags=["billing"])


def _is_razorpay_configured(settings: Settings) -> bool:
    return bool(settings.razorpay_key_id.strip() and settings.razorpay_key_secret.strip())


async def _build_subscription_overview(
    settings: Settings, repo, user
) -> SubscriptionOverviewResponse:
    usage_date, chat_used, img_used = await repo.get_user_daily_usage(user.id)
    if is_owner_email(settings, user.email) or getattr(user, "role", "user") == "creator":
        return SubscriptionOverviewResponse(
            role="creator",
            is_creator=True,
            plan="creator",
            billing_cycle="lifetime",
            status="active",
            cancel_at_period_end=False,
            current_period_start=user.created_at,
            current_period_end=None,
            usage=UsageQuotaSummary(
                usage_date=usage_date,
                chat_turns_used=chat_used,
                chat_turns_limit=999999,
                image_gens_used=img_used,
                image_gens_limit=999999,
            ),
            razorpay_configured=_is_razorpay_configured(settings),
            billing_history=[],
        )

    plan = normalize_plan_name(user.plan)
    sub_row = await repo.get_subscription_row(user.id)
    chat_limit, img_limit = get_plan_limits(settings, plan)
    history = await repo.list_billing_history(user.id, limit=20)

    cycle: BillingCycle = "monthly"
    status = "active"
    cancel_at_period_end = False
    period_start = None
    period_end = None

    if sub_row:
        plan = normalize_plan_name(sub_row.get("plan") or plan)
        cycle = "yearly" if sub_row.get("billing_cycle") == "yearly" else "monthly"
        status = sub_row.get("status") or "active"
        cancel_at_period_end = bool(sub_row.get("cancel_at_period_end"))
        period_start = sub_row.get("current_period_start")
        period_end = sub_row.get("current_period_end")
        # Update limits in case subscription row changed plan
        chat_limit, img_limit = get_plan_limits(settings, plan)

    return SubscriptionOverviewResponse(
        role="user",
        is_creator=False,
        plan=plan,
        billing_cycle=cycle,
        status=status,
        cancel_at_period_end=cancel_at_period_end,
        current_period_start=period_start,
        current_period_end=period_end,
        usage=UsageQuotaSummary(
            usage_date=usage_date,
            chat_turns_used=chat_used,
            chat_turns_limit=chat_limit,
            image_gens_used=img_used,
            image_gens_limit=img_limit,
        ),
        razorpay_configured=_is_razorpay_configured(settings),
        billing_history=history,
    )


@router.get("/plans", response_model=PlansCatalogResponse)
async def get_plans_catalog(request: Request) -> PlansCatalogResponse:
    settings: Settings = request.app.state.settings
    plans, comparison = build_plans_catalog(settings)
    configured = _is_razorpay_configured(settings)
    return PlansCatalogResponse(
        currency="INR",
        plans=plans,
        comparison=comparison,
        razorpay_configured=configured,
        razorpay_key_id=settings.razorpay_key_id.strip() if configured else "",
        integration_requirements=list(RAZORPAY_INTEGRATION_REQUIREMENTS),
    )


@router.get("/subscription", response_model=SubscriptionOverviewResponse)
async def get_subscription_overview(request: Request) -> SubscriptionOverviewResponse:
    actor = await resolve_actor_from_request(request, require_user=True)
    assert actor.user is not None
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo
    return await _build_subscription_overview(settings, repo, actor.user)


@router.post("/checkout/order", response_model=CheckoutOrderResponse)
async def create_razorpay_order(
    body: CheckoutOrderRequest,
    request: Request,
) -> CheckoutOrderResponse:
    actor = await resolve_actor_from_request(request, require_user=True)
    assert actor.user is not None
    if actor.is_creator:
        raise HTTPException(
            status_code=400,
            detail="Creator Edition includes all features permanently free with zero subscription charges.",
        )
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    if not _is_razorpay_configured(settings):
        raise HTTPException(
            status_code=503,
            detail=(
                "Razorpay India payment gateway is not configured on this server yet. "
                "Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in backend/.env to create verified INR orders."
            ),
        )

    amount_paise = get_authoritative_amount_paise(body.plan, body.billing_cycle)
    receipt = f"vf_{actor.user.id[:8]}_{uuid.uuid4().hex[:8]}"

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                "https://api.razorpay.com/v1/orders",
                auth=(settings.razorpay_key_id.strip(), settings.razorpay_key_secret.strip()),
                json={
                    "amount": amount_paise,
                    "currency": "INR",
                    "receipt": receipt,
                    "notes": {
                        "user_id": actor.user.id,
                        "plan": body.plan,
                        "billing_cycle": body.billing_cycle,
                    },
                },
            )
    except httpx.HTTPError as exc:
        logger.warning("Razorpay order API network failure: %s", exc)
        raise HTTPException(
            status_code=502,
            detail="Could not reach Razorpay payment gateway right now. Please try again.",
        ) from exc

    if resp.status_code < 200 or resp.status_code >= 300:
        logger.warning("Razorpay order creation returned status=%s", resp.status_code)
        raise HTTPException(
            status_code=502,
            detail="Razorpay rejected the order creation request. Verify your RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
        )

    order_data = resp.json()
    order_id = str(order_data.get("id") or "").strip()
    if not order_id:
        raise HTTPException(
            status_code=502,
            detail="Razorpay response did not contain a valid order id.",
        )

    await repo.create_billing_payment(
        user_id=actor.user.id,
        plan=body.plan,
        billing_cycle=body.billing_cycle,
        amount_paise=amount_paise,
        razorpay_order_id=order_id,
    )

    return CheckoutOrderResponse(
        order_id=order_id,
        razorpay_key_id=settings.razorpay_key_id.strip(),
        amount_paise=amount_paise,
        amount_inr=amount_paise // 100,
        currency="INR",
        plan=body.plan,
        billing_cycle=body.billing_cycle,
        user_name=actor.user.name,
        user_email=actor.user.email,
    )


@router.post("/checkout/verify", response_model=SubscriptionOverviewResponse)
async def verify_razorpay_checkout(
    body: CheckoutVerifyRequest,
    request: Request,
) -> SubscriptionOverviewResponse:
    actor = await resolve_actor_from_request(request, require_user=True)
    assert actor.user is not None
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    if not _is_razorpay_configured(settings):
        raise HTTPException(
            status_code=503,
            detail="Razorpay key secret is not configured on backend; cannot verify payment.",
        )

    payment_row = await repo.get_payment_by_order_id(body.razorpay_order_id)
    if payment_row is None or payment_row["user_id"] != actor.user.id:
        raise HTTPException(
            status_code=404,
            detail="Order record not found for your account.",
        )

    # Constant-time HMAC-SHA256 check strictly required before granting any paid tier
    payload = f"{body.razorpay_order_id}|{body.razorpay_payment_id}".encode("utf-8")
    expected_sig = hmac.new(
        settings.razorpay_key_secret.strip().encode("utf-8"),
        payload,
        hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(expected_sig, body.razorpay_signature.strip()):
        await repo.mark_payment_failed(body.razorpay_order_id)
        raise HTTPException(
            status_code=400,
            detail="Payment signature verification failed. Subscription was not activated.",
        )

    activated = await repo.mark_payment_paid_and_activate(
        razorpay_order_id=body.razorpay_order_id,
        razorpay_payment_id=body.razorpay_payment_id,
        razorpay_signature=body.razorpay_signature.strip(),
    )
    if activated is None:
        raise HTTPException(status_code=404, detail="Unable to finalize verified payment.")

    refreshed_user = await repo.get_user_by_email(actor.user.email)
    return await _build_subscription_overview(settings, repo, refreshed_user or actor.user)


@router.post("/subscription/cancel", response_model=SubscriptionOverviewResponse)
async def cancel_subscription(
    body: SubscriptionCancelRequest,
    request: Request,
) -> SubscriptionOverviewResponse:
    actor = await resolve_actor_from_request(request, require_user=True)
    assert actor.user is not None
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    if actor.is_creator:
        return await _build_subscription_overview(settings, repo, actor.user)
    current_plan = normalize_plan_name(actor.user.plan)
    if current_plan == "free":
        raise HTTPException(
            status_code=400,
            detail="You are already on the Free plan.",
        )

    sub_row = await repo.get_subscription_row(actor.user.id)
    cycle: BillingCycle = (
        "yearly" if (sub_row and sub_row.get("billing_cycle") == "yearly") else "monthly"
    )
    now = datetime.now(timezone.utc).isoformat()

    if body.immediate:
        await repo.upsert_subscription(
            user_id=actor.user.id,
            plan="free",
            billing_cycle=cycle,
            status="canceled",
            cancel_at_period_end=False,
            current_period_start=sub_row.get("current_period_start") if sub_row else now,
            current_period_end=now,
        )
    else:
        await repo.upsert_subscription(
            user_id=actor.user.id,
            plan=current_plan,
            billing_cycle=cycle,
            status="canceled",
            cancel_at_period_end=True,
            current_period_start=sub_row.get("current_period_start") if sub_row else now,
            current_period_end=sub_row.get("current_period_end") if sub_row else None,
        )

    refreshed_user = await repo.get_user_by_email(actor.user.email)
    return await _build_subscription_overview(settings, repo, refreshed_user or actor.user)


@router.post("/subscription/resume", response_model=SubscriptionOverviewResponse)
async def resume_subscription(request: Request) -> SubscriptionOverviewResponse:
    actor = await resolve_actor_from_request(request, require_user=True)
    assert actor.user is not None
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    if actor.is_creator:
        return await _build_subscription_overview(settings, repo, actor.user)
    current_plan = normalize_plan_name(actor.user.plan)
    if current_plan == "free":
        raise HTTPException(
            status_code=400,
            detail="Only active Pro or Ultra subscriptions can resume auto-renewal.",
        )

    sub_row = await repo.get_subscription_row(actor.user.id)
    cycle: BillingCycle = (
        "yearly" if (sub_row and sub_row.get("billing_cycle") == "yearly") else "monthly"
    )
    await repo.upsert_subscription(
        user_id=actor.user.id,
        plan=current_plan,
        billing_cycle=cycle,
        status="active",
        cancel_at_period_end=False,
        current_period_start=sub_row.get("current_period_start") if sub_row else None,
        current_period_end=sub_row.get("current_period_end") if sub_row else None,
    )
    refreshed_user = await repo.get_user_by_email(actor.user.email)
    return await _build_subscription_overview(settings, repo, refreshed_user or actor.user)


@router.post("/subscription/downgrade", response_model=SubscriptionOverviewResponse)
async def downgrade_to_free(request: Request) -> SubscriptionOverviewResponse:
    actor = await resolve_actor_from_request(request, require_user=True)
    assert actor.user is not None
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    await repo.upsert_subscription(
        user_id=actor.user.id,
        plan="free",
        billing_cycle="monthly",
        status="active",
        cancel_at_period_end=False,
        current_period_start=datetime.now(timezone.utc).isoformat(),
        current_period_end=None,
    )
    refreshed_user = await repo.get_user_by_email(actor.user.email)
    return await _build_subscription_overview(settings, repo, refreshed_user or actor.user)


@router.post("/webhook/razorpay")
async def razorpay_webhook(request: Request) -> dict[str, bool]:
    """Handle verified Razorpay asynchronous payment.captured / payment.failed webhooks."""
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    webhook_secret = settings.razorpay_webhook_secret.strip()
    if not webhook_secret:
        raise HTTPException(
            status_code=503,
            detail="RAZORPAY_WEBHOOK_SECRET is not configured on this server.",
        )

    raw_body = await request.body()
    sig_header = (request.headers.get("x-razorpay-signature") or "").strip()
    expected = hmac.new(
        webhook_secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    if not sig_header or not hmac.compare_digest(expected, sig_header):
        raise HTTPException(status_code=401, detail="Invalid Razorpay webhook signature.")

    try:
        event = json.loads(raw_body.decode("utf-8"))
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Malformed webhook JSON.") from exc

    evt_type = str(event.get("event") or "")
    payment_entity = (
        event.get("payload", {}).get("payment", {}).get("entity", {}) or {}
    )
    order_id = str(payment_entity.get("order_id") or "")
    payment_id = str(payment_entity.get("id") or "")

    if evt_type == "payment.captured" and order_id and payment_id:
        await repo.mark_payment_paid_and_activate(
            razorpay_order_id=order_id,
            razorpay_payment_id=payment_id,
            razorpay_signature=sig_header,
        )
    elif evt_type == "payment.failed" and order_id:
        await repo.mark_payment_failed(order_id)

    return {"ok": True}
