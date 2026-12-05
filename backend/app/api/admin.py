"""Creator-only platform administration endpoints (strictly gated by OWNER_EMAIL RBAC)."""

from fastapi import APIRouter, HTTPException, Request

from app.config import Settings
from app.models.schemas import (
    AdminLimitsConfig,
    AdminOverviewResponse,
    AdminUserPlanUpdateRequest,
    AdminUserSummary,
)
from app.services.auth_utils import require_creator
from app.services.plans import is_owner_email

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _build_limits_config(settings: Settings) -> AdminLimitsConfig:
    return AdminLimitsConfig(
        guest_max_turns=settings.guest_max_turns,
        free_daily_chat_limit=settings.free_daily_chat_limit,
        free_daily_image_limit=settings.free_daily_image_limit,
        pro_daily_chat_limit=settings.pro_daily_chat_limit,
        pro_daily_image_limit=settings.pro_daily_image_limit,
        ultra_daily_chat_limit=settings.ultra_daily_chat_limit,
        ultra_daily_image_limit=settings.ultra_daily_image_limit,
    )


async def _build_admin_overview(request: Request) -> AdminOverviewResponse:
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo
    stats = await repo.get_platform_stats()
    raw_users = await repo.list_all_users_with_usage(settings.owner_email)

    users: list[AdminUserSummary] = []
    plan_counts = {"free": 0, "pro": 0, "ultra": 0, "creator": 0}
    for row in raw_users:
        is_owner = is_owner_email(settings, row["email"])
        role = "creator" if is_owner else "user"
        plan = "creator" if is_owner else row["plan"]
        plan_counts[plan] = plan_counts.get(plan, 0) + 1
        users.append(
            AdminUserSummary(
                id=row["id"],
                name=row["name"],
                email=row["email"],
                provider=row["provider"],
                role=role,
                plan=plan,
                chat_turns_today=row["chat_turns_today"],
                image_gens_today=row["image_gens_today"],
                created_at=row["created_at"],
            )
        )

    bundle = getattr(request.app.state, "providers", None)
    providers_map = {
        "stt": bundle.stt.name if bundle else settings.stt_provider,
        "llm": bundle.llm.name if bundle else settings.llm_provider,
        "tts": bundle.tts.name if (bundle and bundle.tts) else "none",
        "search": bundle.search.name if (bundle and bundle.search) else "none",
        "image": bundle.image.name if (bundle and bundle.image) else "none",
    }
    configured_keys_map = {
        "gemini": bool(settings.gemini_api_key),
        "groq": bool(settings.groq_api_key),
        "tavily": bool(settings.tavily_api_key),
        "openai_compat": bool(settings.openai_compat_api_key),
    }

    return AdminOverviewResponse(
        total_users=len(users),
        total_conversations=stats["conversations"],
        total_messages=stats["messages"],
        plan_counts=plan_counts,
        limits=_build_limits_config(settings),
        providers=providers_map,
        configured_keys=configured_keys_map,
        razorpay_configured=bool(
            settings.razorpay_key_id.strip() and settings.razorpay_key_secret.strip()
        ),
        users=users,
    )


@router.get("/overview", response_model=AdminOverviewResponse)
async def get_admin_overview(request: Request) -> AdminOverviewResponse:
    await require_creator(request)
    return await _build_admin_overview(request)


@router.patch("/users/{target_user_id}/plan", response_model=AdminOverviewResponse)
async def admin_update_user_plan(
    target_user_id: str,
    body: AdminUserPlanUpdateRequest,
    request: Request,
) -> AdminOverviewResponse:
    actor = await require_creator(request)
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    target = await repo.get_user_identity_by_id(target_user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Target user not found.")
    if (actor.user and target_user_id == actor.user.id) or is_owner_email(
        settings, target["email"]
    ):
        raise HTTPException(
            status_code=400,
            detail="Creator account remains permanently active at Creator Edition.",
        )

    await repo.upsert_subscription(
        user_id=target_user_id,
        plan=body.plan,
        billing_cycle="monthly",
        status="active",
        cancel_at_period_end=False,
    )
    return await _build_admin_overview(request)


@router.patch("/limits", response_model=AdminOverviewResponse)
async def admin_update_limits(
    body: AdminLimitsConfig,
    request: Request,
) -> AdminOverviewResponse:
    await require_creator(request)
    settings: Settings = request.app.state.settings
    repo = request.app.state.repo

    settings.guest_max_turns = body.guest_max_turns
    settings.free_daily_chat_limit = body.free_daily_chat_limit
    settings.free_daily_image_limit = body.free_daily_image_limit
    settings.pro_daily_chat_limit = body.pro_daily_chat_limit
    settings.pro_daily_image_limit = body.pro_daily_image_limit
    settings.ultra_daily_chat_limit = body.ultra_daily_chat_limit
    settings.ultra_daily_image_limit = body.ultra_daily_image_limit

    await repo.save_runtime_limits(body.model_dump())
    return await _build_admin_overview(request)
