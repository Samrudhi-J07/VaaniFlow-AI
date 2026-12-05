"""Image upload, AI image generation, validation, and secure local serving endpoints."""

import asyncio
from pathlib import Path
import re
import time
from typing import Literal, Optional
import uuid
from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from app.config import Settings
from app.models.schemas import (
    GenerateImageRequest,
    GenerateImageResponse,
    GeneratedImageRecord,
    ImageAttachment,
)
from app.providers.base import (
    ImageGenerationProvider,
    ProviderError,
    ProviderTimeoutError,
)
from app.services.auth_utils import resolve_actor_from_request
from app.services.plans import get_plan_limits, normalize_plan_name

router = APIRouter(tags=["images"])

SAFE_IMAGE_NAME_RE = re.compile(r"^(?:gen-)?[a-f0-9-]{8,64}\.(jpg|png|webp)$")

MIME_EXTENSION_MAP: dict[Literal["image/jpeg", "image/png", "image/webp"], str] = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}

EXT_MIME_MAP: dict[str, Literal["image/jpeg", "image/png", "image/webp"]] = {
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


def resolve_image_upload_dir(settings: Settings) -> Path:
    """Resolve and create the directory storing validated uploaded images."""
    if settings.image_upload_dir.strip():
        target = Path(settings.image_upload_dir.strip())
    else:
        db_parent = Path(settings.sqlite_db_path).resolve().parent
        target = db_parent / "uploads" / "images"
    target.mkdir(parents=True, exist_ok=True)
    return target


def _detect_image_mime_from_bytes(
    data: bytes, declared_type: str, filename: str
) -> Literal["image/jpeg", "image/png", "image/webp"]:
    """Verify actual image magic bytes so unsupported or spoofed files are rejected."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"

    ext = Path(filename or "").suffix.lower()
    hint = f"{declared_type or ''} {ext}"
    raise HTTPException(
        status_code=415,
        detail=(
            f"Unsupported or corrupt image format ({hint.strip() or 'unknown'}). "
            "Supported formats: JPG, JPEG, PNG, and WEBP."
        ),
    )


@router.post("/api/images/upload", response_model=ImageAttachment)
async def upload_image(
    request: Request,
    file: UploadFile = File(...),
) -> ImageAttachment:
    """Validate and store a user-uploaded JPG, JPEG, PNG, or WEBP image."""
    settings: Settings = request.app.state.settings
    raw_name = Path(file.filename or "image.png").name[:180]
    declared_type = (file.content_type or "").lower()

    data = await file.read()
    if len(data) == 0:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
    if len(data) > settings.max_image_bytes:
        limit_mb = max(1, settings.max_image_bytes // (1024 * 1024))
        raise HTTPException(
            status_code=413,
            detail=f"Image exceeds the maximum allowed size of {limit_mb} MB.",
        )

    mime_type = _detect_image_mime_from_bytes(data, declared_type, raw_name)
    ext = MIME_EXTENSION_MAP[mime_type]
    image_id = str(uuid.uuid4())
    stored_name = f"{image_id}{ext}"

    upload_dir = resolve_image_upload_dir(settings)
    dest_path = upload_dir / stored_name
    dest_path.write_bytes(data)

    return ImageAttachment(
        id=image_id,
        stored_name=stored_name,
        filename=raw_name,
        mime_type=mime_type,
        size_bytes=len(data),
        url=f"/api/uploads/images/{stored_name}",
    )


@router.get("/api/uploads/images/{stored_name}")
async def serve_uploaded_image(stored_name: str, request: Request) -> FileResponse:
    """Serve a validated stored image attachment cleanly with strict filename verification."""
    if not SAFE_IMAGE_NAME_RE.match(stored_name):
        raise HTTPException(status_code=400, detail="Invalid image reference.")

    settings: Settings = request.app.state.settings
    upload_dir = resolve_image_upload_dir(settings)
    file_path = (upload_dir / stored_name).resolve()
    if file_path.parent != upload_dir.resolve() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Image not found.")

    ext = file_path.suffix.lower()
    media_type = EXT_MIME_MAP.get(ext, "application/octet-stream")
    return FileResponse(
        path=file_path,
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=86400"},
    )


async def generate_and_store_images(
    image_provider: ImageGenerationProvider,
    settings: Settings,
    prompt: str,
    caption: str,
    count: int = 1,
    aspect_ratio: str = "16:9",
) -> list[GeneratedImageRecord]:
    """Generate image bytes with the active provider and persist cleanly on disk."""
    raw_items = await image_provider.generate_images(
        prompt=prompt,
        count=count,
        aspect_ratio=aspect_ratio,
    )
    upload_dir = resolve_image_upload_dir(settings)
    saved: list[GeneratedImageRecord] = []
    for item in raw_items:
        mime = (item.mime_type or "image/png").lower()
        ext = ".jpg" if "jpeg" in mime or "jpg" in mime else (".webp" if "webp" in mime else ".png")
        img_id = str(uuid.uuid4())
        stored_name = f"gen-{img_id}{ext}"
        dest = upload_dir / stored_name
        await asyncio.to_thread(dest.write_bytes, item.data)
        saved.append(
            GeneratedImageRecord(
                id=img_id,
                stored_name=stored_name,
                url=f"/api/uploads/images/{stored_name}",
                prompt=item.revised_prompt or prompt,
                caption=caption or prompt[:140],
                mime_type=mime,
                aspect_ratio=aspect_ratio,
                provider=image_provider.name,
            )
        )
    return saved


@router.post("/api/images/generate", response_model=GenerateImageResponse)
async def generate_ai_images(
    body: GenerateImageRequest,
    request: Request,
) -> GenerateImageResponse:
    """Generate, regenerate, or create variations of AI imagery using backend API keys."""
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(
            status_code=403,
            detail="Sign in or create a free account to generate AI images.",
        )

    bundle = getattr(request.app.state, "providers", None)
    image_provider: Optional[ImageGenerationProvider] = (
        getattr(bundle, "image", None) if bundle else None
    )
    if image_provider is None:
        raise HTTPException(
            status_code=503,
            detail=(
                "AI image generation is not configured yet. Set GEMINI_API_KEY "
                "(IMAGE_PROVIDER=gemini) or OPENAI_COMPAT_API_KEY (IMAGE_PROVIDER=openai_compat) in backend/.env."
            ),
        )

    settings: Settings = request.app.state.settings
    repo = getattr(request.app.state, "repo", None)

    if actor.user is not None and repo is not None and not actor.is_creator:
        plan = normalize_plan_name(actor.user.plan)
        _, img_limit = get_plan_limits(settings, plan)
        _, _, img_used_today = await repo.get_user_daily_usage(actor.user.id)
        if img_used_today >= img_limit:
            raise HTTPException(
                status_code=429,
                detail=(
                    f"Daily AI image limit ({img_limit}/day) reached on your {plan.title()} plan. "
                    "Upgrade to Pro or Ultra in Plans for higher AI image generation limits."
                ),
            )

    t0 = time.perf_counter()

    effective_prompt = body.prompt
    if body.mode == "regenerate":
        effective_prompt = f"{body.prompt} — fresh refined composition and lighting"
    elif body.mode == "variations":
        effective_prompt = f"{body.prompt} — creative visual variation"

    try:
        generated = await generate_and_store_images(
            image_provider=image_provider,
            settings=settings,
            prompt=effective_prompt,
            caption=body.caption or body.prompt[:140],
            count=body.count,
            aspect_ratio=body.aspect_ratio,
        )
    except ProviderTimeoutError as exc:
        raise HTTPException(
            status_code=504,
            detail="Image generation timed out. Please try again.",
        ) from exc
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail="Image generation failed unexpectedly. Please try again.",
        ) from exc

    if repo is not None and body.message_id and generated:
        await repo.save_message_generated_images(
            message_id=body.message_id,
            new_images=generated,
            replace=(body.mode == "regenerate"),
        )
    if actor.user is not None and repo is not None and generated:
        await repo.increment_user_daily_usage(actor.user.id, image_delta=len(generated))

    return GenerateImageResponse(
        images=generated,
        provider=image_provider.name,
        generation_ms=round((time.perf_counter() - t0) * 1000.0, 1),
    )
