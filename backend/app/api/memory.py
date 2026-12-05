"""Opt-in conversational memory and privacy control endpoints."""

from fastapi import APIRouter, HTTPException, Request

from app.models.schemas import (
    CreateMemoryRequest,
    MemoryItem,
    MemorySettingsUpdate,
    MemoryStateResponse,
)
from app.services.auth_utils import resolve_actor_from_request

router = APIRouter(prefix="/api/memory", tags=["memory"])


@router.get("", response_model=MemoryStateResponse)
async def get_memory_state(request: Request) -> MemoryStateResponse:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        return MemoryStateResponse(enabled=False, items=[])
    repo = request.app.state.repo
    enabled = await repo.get_memory_enabled(user_id=actor.user_id)
    items = await repo.list_memories(user_id=actor.user_id)
    return MemoryStateResponse(enabled=enabled, items=items)


@router.patch("/settings", response_model=MemoryStateResponse)
async def update_memory_settings(
    body: MemorySettingsUpdate, request: Request
) -> MemoryStateResponse:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(
            status_code=403,
            detail="Sign in or create a free account to enable personalized memory.",
        )
    repo = request.app.state.repo
    enabled = await repo.set_memory_enabled(body.enabled, user_id=actor.user_id)
    items = await repo.list_memories(user_id=actor.user_id)
    return MemoryStateResponse(enabled=enabled, items=items)


@router.post("", response_model=MemoryItem, status_code=201)
async def create_memory(body: CreateMemoryRequest, request: Request) -> MemoryItem:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(
            status_code=403,
            detail="Sign in or create a free account to save conversational memory.",
        )
    repo = request.app.state.repo
    return await repo.add_memory(
        content=body.content, category=body.category, user_id=actor.user_id
    )


@router.delete("/{memory_id}")
async def delete_memory(memory_id: str, request: Request) -> dict[str, bool]:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(status_code=403, detail="Sign in required.")
    repo = request.app.state.repo
    deleted = await repo.delete_memory(memory_id, user_id=actor.user_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Memory item not found.")
    return {"deleted": True}


@router.delete("")
async def clear_memories(request: Request) -> dict[str, int]:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(status_code=403, detail="Sign in required.")
    repo = request.app.state.repo
    removed = await repo.clear_memories(user_id=actor.user_id)
    return {"deleted_count": removed}
