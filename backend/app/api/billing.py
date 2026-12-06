"""India Razorpay billing, prepaid membership lifecycle, webhook idempotency, and quota endpoints."""

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import logging
import uuid
from fastapi import APIRouter, HTTPException, Request
import httpx

from app.config import Settings
from app.models.schemas import (
    CheckoutFailureRequest,
    CheckoutOrderRequest,
    CheckoutOrderResponse,
    CheckoutVerifyRequest,
    PlansCatalogResponse,
    SubscriptionCancelRequest,
    SubscriptionOverviewResponse,
    UsageQuotaSummary,
)
from app.services.auth_utils import ActorContext, resolve_actor_from_request
from app.services.entitlements import resolve_entitlements
from app.services.plans import (
    RAZORPAY_INTEGRATION_REQUIREMENTS,
    build_plans_catalog,
    get_authoritative_amount_paise,
    normalize_plan_name,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/billing", tags=["billing"])


def _is_razorpay_configured(settings: Settings) -> bool:
    return bool(settings.razorpay_key_id.strip() and settings.razorpay_key_secret.strip())


async def _build_subscription_overview(
    settings: Settings, repo, user
) -> SubscriptionOverviewResponse:
    ent = await resolve_entitlements(settings, repo, actor=ActorContext(user=user))
    history = (
        []
        if ent.is_creator
        else await repo.list_billing_history(user.id, limit=25)
    )
    return SubscriptionOverviewResponse(
        role="creator" if ent.is_creator else "user",
        is_creator=ent.is_creator,
        plan=ent.effective_plan,
        billing_cycle=ent.billing_cycle,
        membership_type=ent.membership_type,
        status=ent.subscription_status,
        cancel_at_period_end=ent.cancel_at_period_end,
        current_period_start=ent.current_period_start,
        current_period_end=ent.current_period_end,
        usage=UsageQuotaSummary(
            usage_date=ent.usage_date,
            chat_turns_used=ent.chat_used,
            chat_turns_limit=ent.chat_limit,
            image_gens_used=ent.image_used,
            image_gens_limit=ent.image_limit,
        ),
        razorpay_configured=_is_razorpay_configured(settings),
        billing_history=history,
    )


async def _fetch_and_validate_razorpay_payment(
    settings: Settings,
    payment_id: str,
    expected_order_id: str,
    expected_amount_paise: int,
) -> dict:
    """Fetch Razorpay payment entity from API to verify amount, currency, order linkage, and status."""
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(
                f"https://api.razorpay.com/v1/payments/{payment_id}",
                auth=(settings.razorpay_key_id.strip(), settings.razorpay_key_secret.strip()),
            )
    except httpx.HTTPError as exc:
        logger.warning("Razorpay payment fetch failed: %s", exc)
        raise HTTPException(
            status_code=502,
            detail="Unable to confirm payment status with Razorpay right now. Please retry verification.",
        ) from exc

    if resp.status_code < 200 or resp.status_code >= 300:
        raise HTTPException(
            status_code=400,
            detail="Razorpay payment lookup failed or payment does not exist.",
        )

    pdata = resp.json()
    p_order_id = str(pdata.get("order_id") or "")
    p_currency = str(pdata.get("currency") or "").upper()
    p_amount = int(pdata.get("amount") or 0)
    p_status = str(pdata.get("status") or "").lower()

    if p_order_id and p_order_id != expected_order_id:
        raise HTTPException(
            status_code=400,
            detail="Payment order mismatch detected. Access was not unlocked.",
        )
    if p_currency != "INR":
        raise HTTPException(
            status_code=400,
            detail=f"Unexpected payment currency ({p_currency}). Only INR payments are accepted.",
        )
    if p_amount != expected_amount_paise:
        raise HTTPException(
            status_code=400,
            detail="Paid amount does not match the selected plan amount.",
        )
    if p_status == "authorized":
        # Explicitly capture if auto-capture did not finalize yet
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                cap = await client.post(
                    f"https://api.razorpay.com/v1/payments/{payment_id}/capture",
                    auth=(settings.razorpay_key_id.strip(), settings.razorpay_key_secret.strip()),
                    json={"amount": expected_amount_paise, "currency": "INR"},
                )
            if 200 <= cap.status_code < 300:
                p_status = str(cap.json().get("status") or "captured").lower()
        except httpx.HTTPError:
            pass

    if p_status != "captured":
        raise HTTPException(
            status_code=400,
            detail=f"Payment status is '{p_status}' rather than captured. Plan was not activated.",
        )
    return pdata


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


@router.post("/checkout/create", response_model=CheckoutOrderResponse)
@router.post("/checkout/order", response_model=CheckoutOrderResponse)
async def create_razorpay_order(
    body: CheckoutOrderRequest,
    request: Request,
) -> CheckoutOrderResponse:
    """Create a fixed-duration prepaid Razorpay Order on the backend."""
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
    duration_days = 365 if body.billing_cycle == "yearly" else 30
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
                    "payment_capture": 1,
                    "notes": {
                        "user_id": actor.user.id,
                        "plan": body.plan,
                        "billing_cycle": body.billing_cycle,
                        "membership_type": "prepaid_fixed",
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
        membership_type="prepaid_fixed",
        duration_days=duration_days,
        user_name=actor.user.name,
        user_email=actor.user.email,
    )


@router.post("/checkout/verify", response_model=SubscriptionOverviewResponse)
async def verify_razorpay_checkout(
    body: CheckoutVerifyRequest,
    request: Request,
) -> SubscriptionOverviewResponse:
    """Verify HMAC-SHA256 signature and Razorpay payment status idempotently before unlocking Pro/Ultra."""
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

    # Constant-time HMAC-SHA256 verification required before any state change
    payload = f"{body.razorpay_order_id}|{body.razorpay_payment_id}".encode("utf-8")
    expected_sig = hmac.new(
        settings.razorpay_key_secret.strip().encode("utf-8"),
        payload,
        hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(expected_sig, body.razorpay_signature.strip()):
        await repo.mark_payment_failed(
            body.razorpay_order_id,
            status="failed",
            reason="Signature verification failed",
        )
        raise HTTPException(
            status_code=400,
            detail="Payment signature verification failed. Membership was not activated.",
        )

    # Idempotency check if already verified earlier
    if payment_row["status"] == "paid":
        if payment_row.get("razorpay_payment_id") == body.razorpay_payment_id:
            refreshed = await repo.get_user_by_email(actor.user.email)
            return await _build_subscription_overview(settings, repo, refreshed or actor.user)
        raise HTTPException(
            status_code=409,
            detail="This order was already finalized with a different payment id.",
        )

    # Verify payment amount, currency, order ID, and captured status with Razorpay API
    await _fetch_and_validate_razorpay_payment(
        settings=settings,
        payment_id=body.razorpay_payment_id,
        expected_order_id=body.razorpay_order_id,
        expected_amount_paise=int(payment_row["amount_paise"]),
    )

    activated = await repo.mark_payment_paid_and_activate(
        razorpay_order_id=body.razorpay_order_id,
        razorpay_payment_id=body.razorpay_payment_id,
        razorpay_signature=body.razorpay_signature.strip(),
    )
    if activated is None:
        raise HTTPException(status_code=404, detail="Unable to finalize verified payment.")
    if activated.get("conflict"):
        raise HTTPException(
            status_code=409,
            detail="Order payment already recorded with another payment id.",
        )

    refreshed_user = await repo.get_user_by_email(actor.user.email)
    return await _build_subscription_overview(settings, repo, refreshed_user or actor.user)


@router.post("/checkout/fail")
async def record_checkout_failure(
    body: CheckoutFailureRequest,
    request: Request,
) -> dict[str, bool]:
    """Record client checkout cancellation or payment failure cleanly without granting plan access."""
    actor = await resolve_actor_from_request(request, require_user=True)
    assert actor.user is not None
    repo = request.app.state.repo
    payment_row = await repo.get_payment_by_order_id(body.razorpay_order_id)
    if payment_row is None or payment_row["user_id"] != actor.user.id:
        raise HTTPException(status_code=404, detail="Order not found for your account.")
    await repo.mark_payment_failed(
        body.razorpay_order_id,
        status=body.status,
        reason=body.reason,
    )
    return {"ok": True}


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
    ent = await resolve_entitlements(settings, repo, actor=actor)
    if ent.effective_plan == "free":
        raise HTTPException(
            status_code=400,
            detail="You are already on the Free plan.",
        )

    now = datetime.now(timezone.utc).isoformat()
    cycle = "yearly" if ent.billing_cycle == "yearly" else "monthly"

    if body.immediate:
        await repo.upsert_subscription(
            user_id=actor.user.id,
            plan="free",
            billing_cycle=cycle,
            status="canceled",
            cancel_at_period_end=False,
            current_period_start=ent.current_period_start or now,
            current_period_end=now,
        )
    else:
        await repo.upsert_subscription(
            user_id=actor.user.id,
            plan=ent.effective_plan,
            billing_cycle=cycle,
            status="canceled",
            cancel_at_period_end=True,
            current_period_start=ent.current_period_start or now,
            current_period_end=ent.current_period_end,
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
    ent = await resolve_entitlements(settings, repo, actor=actor)
    if ent.effective_plan == "free":
        raise HTTPException(
            status_code=400,
            detail="Only active Pro or Ultra prepaid passes can reactivate status.",
        )

    await repo.upsert_subscription(
        user_id=actor.user.id,
        plan=ent.effective_plan,
        billing_cycle="yearly" if ent.billing_cycle == "yearly" else "monthly",
        status="active",
        cancel_at_period_end=False,
        current_period_start=ent.current_period_start,
        current_period_end=ent.current_period_end,
    )
    refreshed_user = await repo.get_user_by_email(actor.user.email)
    return await _build_subscription_overview(settings, repo, refreshed_user or actor.user)


@router.post("/subscription/downgrade", response_model=SubscriptionOverviewResponse)
async def downgrade_to_free(request: Request) -> SubscriptionOverviewResponse:
    actor = await resolve_actor_from_request(request, require_user=True)
    assert actor.user is not None
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    if actor.is_creator:
        return await _build_subscription_overview(settings, repo, actor.user)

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
async def razorpay_webhook(request: Request) -> dict:
    """Verify raw Razorpay webhook HMAC-SHA256 signature with idempotent event-ID tracking."""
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
    event_id = (
        (request.headers.get("x-razorpay-event-id") or "").strip()
        or str(event.get("id") or "").strip()
        or hashlib.sha256(raw_body).hexdigest()
    )

    # Atomic duplicate-delivery guard
    is_new = await repo.record_webhook_event_if_new(event_id, evt_type)
    if not is_new:
        return {"ok": True, "duplicate": True}

    payload = event.get("payload") or {}
    payment_entity = (payload.get("payment") or {}).get("entity") or {}
    sub_entity = (payload.get("subscription") or {}).get("entity") or {}
    order_id = str(payment_entity.get("order_id") or "")
    payment_id = str(payment_entity.get("id") or "")

    if evt_type == "payment.captured" and order_id and payment_id:
        p_row = await repo.get_payment_by_order_id(order_id)
        if p_row is not None:
            expected_amt = int(p_row["amount_paise"])
            evt_amt = int(payment_entity["amount"]) if "amount" in payment_entity else expected_amt
            evt_cur = str(payment_entity.get("currency") or "INR").upper()
            if evt_amt == expected_amt and evt_cur == "INR":
                await repo.mark_payment_paid_and_activate(
                    razorpay_order_id=order_id,
                    razorpay_payment_id=payment_id,
                    razorpay_signature=sig_header,
                )

    elif evt_type == "payment.failed" and order_id:
        reason = str(payment_entity.get("error_description") or "Payment failed")
        await repo.mark_payment_failed(order_id, status="failed", reason=reason)

    elif evt_type in (
        "subscription.activated",
        "subscription.charged",
        "subscription.cancelled",
        "subscription.halted",
    ):
        notes = sub_entity.get("notes") or {}
        sub_user_id = str(notes.get("user_id") or "").strip()
        if sub_user_id:
            identity = await repo.get_user_identity_by_id(sub_user_id)
            if identity is not None:
                sub_plan = normalize_plan_name(str(notes.get("plan") or identity["plan"]))
                cycle = "yearly" if notes.get("billing_cycle") == "yearly" else "monthly"
                now_dt = datetime.now(timezone.utc)
                days = 365 if cycle == "yearly" else 30
                period_end = (now_dt + timedelta(days=days)).isoformat()
                if evt_type in ("subscription.activated", "subscription.charged"):
                    await repo.upsert_subscription(
                        user_id=sub_user_id,
                        plan=sub_plan if sub_plan in ("pro", "ultra") else "pro",
                        billing_cycle=cycle,
                        status="active",
                        cancel_at_period_end=False,
                        current_period_start=now_dt.isoformat(),
                        current_period_end=period_end,
                    )
                elif evt_type == "subscription.cancelled":
                    sub_row = await repo.get_subscription_row(sub_user_id)
                    await repo.upsert_subscription(
                        user_id=sub_user_id,
                        plan=sub_plan,
                        billing_cycle=cycle,
                        status="canceled",
                        cancel_at_period_end=True,
                        current_period_start=sub_row.get("current_period_start") if sub_row else now_dt.isoformat(),
                        current_period_end=sub_row.get("current_period_end") if sub_row else None,
                    )
                elif evt_type == "subscription.halted":
                    sub_row = await repo.get_subscription_row(sub_user_id)
                    await repo.upsert_subscription(
                        user_id=sub_user_id,
                        plan="free",
                        billing_cycle=cycle,
                        status="halted",
                        cancel_at_period_end=False,
                        current_period_start=sub_row.get("current_period_start") if sub_row else None,
                        current_period_end=sub_row.get("current_period_end") if sub_row else None,
                    )

    return {"ok": True}
