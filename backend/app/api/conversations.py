"""Conversation history CRUD, search, rename, pin, delete, and secure export endpoints."""

from datetime import datetime, timezone
import json
import re
from typing import Literal, Optional
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

from app.models.schemas import (
    ConversationDetail,
    ConversationSummary,
    CreateConversationRequest,
    PinConversationRequest,
    RenameConversationRequest,
)
from app.services.auth_utils import resolve_actor_from_request

router = APIRouter(prefix="/api/conversations", tags=["conversations"])

ExportFormat = Literal["txt", "md", "markdown", "json"]


def _safe_export_filename(title: str, ext: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", title.strip()).strip("-_").lower()
    if not slug:
        slug = "vaaniflow-conversation"
    slug = slug[:48].rstrip("-_") or "vaaniflow-conversation"
    return f"{slug}.{ext}"


def _sanitize_export_messages(detail: ConversationDetail) -> list[dict]:
    """Strip internal database IDs and private storage metadata from exported messages."""
    sanitized: list[dict] = []
    for m in detail.messages:
        item: dict = {
            "role": m.role,
            "content": m.content,
            "language": m.language,
            "created_at": m.created_at,
        }
        if m.knowledge_basis:
            item["knowledge_basis"] = m.knowledge_basis
        if m.search_query:
            item["search_query"] = m.search_query
        if m.sources:
            item["sources"] = [
                {
                    "title": s.title,
                    "url": s.url,
                    **({"published_date": s.published_date} if s.published_date else {}),
                }
                for s in m.sources
            ]
        if m.action_card:
            item["action_card"] = {
                "card_type": m.action_card.card_type,
                "title": m.action_card.title,
                "summary": m.action_card.summary,
                "items": list(m.action_card.items),
            }
        if m.follow_up_questions:
            item["follow_up_questions"] = list(m.follow_up_questions)
        if m.attachments:
            item["attachments"] = [
                {"filename": a.filename, "mime_type": a.mime_type}
                for a in m.attachments
            ]
        if m.generated_images:
            item["generated_images"] = [
                {
                    "prompt": g.prompt,
                    "caption": g.caption,
                    "aspect_ratio": g.aspect_ratio,
                }
                for g in m.generated_images
            ]
        sanitized.append(item)
    return sanitized


def _format_txt_export(detail: ConversationDetail) -> str:
    lines = [
        "VaaniFlow AI — Conversation Export",
        f"Title: {detail.title}",
        f"Created: {detail.created_at}",
        f"Updated: {detail.updated_at}",
        f"Language: {detail.preferred_language}",
        f"Pinned: {'Yes' if detail.is_pinned else 'No'}",
        f"Messages: {len(detail.messages)}",
        "=" * 64,
        "",
    ]
    for idx, m in enumerate(detail.messages, start=1):
        speaker = "You" if m.role == "user" else "VaaniFlow AI"
        lines.append(f"[{idx}] {speaker} ({m.created_at} | {m.language})")
        lines.append(m.content)
        if m.sources:
            lines.append("Sources:")
            for src in m.sources:
                lines.append(f"  - {src.title}: {src.url}")
        if m.action_card:
            lines.append(f"Action Card — {m.action_card.title}: {m.action_card.summary}")
            for entry in m.action_card.items:
                lines.append(f"  * {entry}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def _format_markdown_export(detail: ConversationDetail) -> str:
    lines = [
        f"# {detail.title}",
        "",
        f"- **Created:** `{detail.created_at}`",
        f"- **Updated:** `{detail.updated_at}`",
        f"- **Language:** `{detail.preferred_language}`",
        f"- **Pinned:** {'Yes' if detail.is_pinned else 'No'}",
        f"- **Messages:** {len(detail.messages)}",
        "",
        "---",
        "",
    ]
    for m in detail.messages:
        speaker = "You" if m.role == "user" else "VaaniFlow AI"
        lines.append(f"### {speaker} · `{m.created_at}` (`{m.language}`)")
        lines.append("")
        lines.append(m.content)
        lines.append("")
        if m.sources:
            lines.append("**Sources:**")
            for src in m.sources:
                safe_title = src.title.replace("[", "(").replace("]", ")")
                lines.append(f"- [{safe_title}]({src.url})")
            lines.append("")
        if m.action_card:
            lines.append(f"> **{m.action_card.title}** — {m.action_card.summary}")
            for entry in m.action_card.items:
                lines.append(f"> - {entry}")
            lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def _format_json_export(detail: ConversationDetail) -> str:
    payload = {
        "title": detail.title,
        "preferred_language": detail.preferred_language,
        "is_pinned": detail.is_pinned,
        "created_at": detail.created_at,
        "updated_at": detail.updated_at,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "message_count": len(detail.messages),
        "messages": _sanitize_export_messages(detail),
    }
    return json.dumps(payload, indent=2, ensure_ascii=False) + "\n"


@router.get("", response_model=list[ConversationSummary])
async def list_conversations(
    request: Request,
    q: Optional[str] = Query(default=None, max_length=200),
) -> list[ConversationSummary]:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        return []
    repo = request.app.state.repo
    if q and q.strip():
        return await repo.search_conversations(q, user_id=actor.user_id)
    return await repo.list_conversations(user_id=actor.user_id)


@router.get("/search", response_model=list[ConversationSummary])
async def search_conversations(
    request: Request,
    q: str = Query(default="", max_length=200),
) -> list[ConversationSummary]:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        return []
    repo = request.app.state.repo
    return await repo.search_conversations(q, user_id=actor.user_id)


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


@router.patch("/{conversation_id}/rename", response_model=ConversationSummary)
async def rename_conversation(
    conversation_id: str,
    body: RenameConversationRequest,
    request: Request,
) -> ConversationSummary:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(status_code=403, detail="Sign in to rename conversations.")
    repo = request.app.state.repo
    updated = await repo.rename_conversation(
        conversation_id,
        title=body.title,
        user_id=actor.user_id,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return updated


@router.patch("/{conversation_id}/pin", response_model=ConversationSummary)
async def pin_conversation(
    conversation_id: str,
    body: PinConversationRequest,
    request: Request,
) -> ConversationSummary:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(status_code=403, detail="Sign in to pin conversations.")
    repo = request.app.state.repo
    updated = await repo.pin_conversation(
        conversation_id,
        is_pinned=body.is_pinned,
        user_id=actor.user_id,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return updated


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


@router.get("/{conversation_id}/export")
async def export_conversation(
    conversation_id: str,
    request: Request,
    format: ExportFormat = Query(default="md"),
) -> Response:
    actor = await resolve_actor_from_request(request)
    if actor.is_guest:
        raise HTTPException(status_code=403, detail="Sign in to export conversations.")
    repo = request.app.state.repo
    conv = await repo.get_conversation(conversation_id, user_id=actor.user_id)
    if conv is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")

    if format == "txt":
        body = _format_txt_export(conv)
        ext = "txt"
        media_type = "text/plain; charset=utf-8"
    elif format == "json":
        body = _format_json_export(conv)
        ext = "json"
        media_type = "application/json; charset=utf-8"
    else:
        body = _format_markdown_export(conv)
        ext = "md"
        media_type = "text/markdown; charset=utf-8"

    filename = _safe_export_filename(conv.title, ext)
    return Response(
        content=body.encode("utf-8"),
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )
