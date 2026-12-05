"""Conversation history CRUD endpoints."""

from fastapi import APIRouter, HTTPException, Request

from app.models.schemas import (
    ConversationDetail,
    ConversationSummary,
    CreateConversationRequest,
)
from app.services.auth_utils import resolve_actor_from_request

router = APIRouter(prefix="/api/conversations", tags=["conversations"])


@router.get("", response_model=list[ConversationSummary])
async def list_conversations(request: Request) -> list[ConversationSummary]:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        return []
    repo = request.app.state.repo
    return await repo.list_conversations(user_id=actor.user_id)


@router.post("", response_model=ConversationSummary, status_code=201)
async def create_conversation(
    body: CreateConversationRequest, request: Request
) -> ConversationSummary:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(
            status_code=403,
            detail="Sign in or create a free account to save conversation history.",
        )
    repo = request.app.state.repo
    return await repo.create_conversation(
        title=body.title,
        preferred_language=body.preferred_language,
        user_id=actor.user_id,
    )


@router.get("/{conversation_id}", response_model=ConversationDetail)
async def get_conversation(conversation_id: str, request: Request) -> ConversationDetail:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(
            status_code=403,
            detail="Sign in to view saved conversation history.",
        )
    repo = request.app.state.repo
    conv = await repo.get_conversation(conversation_id, user_id=actor.user_id)
    if conv is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return conv


@router.delete("/{conversation_id}")
async def delete_conversation(conversation_id: str, request: Request) -> dict[str, bool]:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(status_code=403, detail="Sign in to manage history.")
    repo = request.app.state.repo
    deleted = await repo.delete_conversation(conversation_id, user_id=actor.user_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return {"deleted": True}
