"""Voice transcription, voice turn, and chat turn endpoints with duplicate-request protection."""

import json
import logging
from pathlib import Path
import time
from typing import Any, Optional
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse

from app.models.schemas import (
    AnswerMode,
    ChatTurnRequest,
    PreferredLanguage,
    TranscribeResponse,
    TurnResponse,
)
from app.providers.base import ProviderError, ProviderTimeoutError
from app.services.auth_utils import resolve_actor_from_request
from app.services.plans import get_plan_limits, normalize_plan_name

logger = logging.getLogger(__name__)

router = APIRouter(tags=["turns"])

ALLOWED_AUDIO_MIME_PREFIXES = (
    "audio/webm",
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/mpeg",
    "audio/mp3",
    "audio/mp4",
    "audio/ogg",
    "audio/aac",
    "video/webm",  # Chrome/Edge MediaRecorder sometimes labels WebM audio blobs as video/webm
)


class RequestDeduplicator:
    """Short-lived TTL guard preventing duplicate concurrent or retried submissions."""

    def __init__(self, ttl_seconds: float = 60.0) -> None:
        self._ttl = ttl_seconds
        self._in_flight: dict[str, float] = {}
        self._completed: dict[str, tuple[float, Any]] = {}

    def _prune(self, now: float) -> None:
        expired_inflight = [k for k, ts in self._in_flight.items() if now - ts > self._ttl]
        for k in expired_inflight:
            self._in_flight.pop(k, None)
        expired_done = [k for k, (ts, _) in self._completed.items() if now - ts > self._ttl]
        for k in expired_done:
            self._completed.pop(k, None)

    def acquire(self, request_id: Optional[str]) -> Optional[Any]:
        if not request_id:
            return None
        now = time.monotonic()
        self._prune(now)
        if request_id in self._completed:
            return self._completed[request_id][1]
        if request_id in self._in_flight:
            raise HTTPException(
                status_code=409,
                detail="Duplicate speech request already in progress.",
            )
        self._in_flight[request_id] = now
        return None

    def complete(self, request_id: Optional[str], response: Any) -> None:
        if not request_id:
            return
        self._in_flight.pop(request_id, None)
        self._completed[request_id] = (time.monotonic(), response)

    def release(self, request_id: Optional[str]) -> None:
        if request_id:
            self._in_flight.pop(request_id, None)


_dedup = RequestDeduplicator()


def _get_orchestrator(request: Request):
    orchestrator = getattr(request.app.state, "orchestrator", None)
    if orchestrator is None:
        raise HTTPException(
            status_code=503,
            detail="AI providers are not configured. Set API keys in backend/.env.",
        )
    return orchestrator


async def _validate_audio_upload(audio: UploadFile, max_audio_bytes: int) -> tuple[bytes, str]:
    content_type = (audio.content_type or "audio/webm").lower()
    if not any(content_type.startswith(prefix) for prefix in ALLOWED_AUDIO_MIME_PREFIXES):
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported audio media type: {content_type}",
        )
    audio_bytes = await audio.read()
    if len(audio_bytes) > max_audio_bytes:
        raise HTTPException(
            status_code=413,
            detail="Audio recording exceeds the maximum allowed size of 10 MB.",
        )
    return audio_bytes, content_type


def _raise_provider_http_error(exc: Exception, context: str) -> None:
    if isinstance(exc, HTTPException):
        raise exc
    if isinstance(exc, ProviderTimeoutError):
        raise HTTPException(
            status_code=504,
            detail=f"The AI provider timed out during {context}. Please try again.",
        ) from exc
    if isinstance(exc, ProviderError):
        logger.warning("%s provider error: %s", context, exc)
        raise HTTPException(
            status_code=502,
            detail=f"The AI provider could not complete {context} right now. Please try again.",
        ) from exc
    logger.exception("%s failed unexpectedly: %s", context, exc)
    raise HTTPException(
        status_code=502,
        detail=f"Unable to process {context} right now. Please try again.",
    ) from exc


@router.post("/api/voice/transcribe", response_model=TranscribeResponse)
async def voice_transcribe(
    request: Request,
    audio: UploadFile = File(...),
    preferred_language: PreferredLanguage = Form(default="auto"),
    speech_language: PreferredLanguage = Form(default="auto"),
    request_id: Optional[str] = Form(default=None),
) -> TranscribeResponse:
    orchestrator = _get_orchestrator(request)
    settings = request.app.state.settings
    cached = _dedup.acquire(request_id)
    if cached is not None:
        return cached

    try:
        audio_bytes, content_type = await _validate_audio_upload(
            audio, settings.max_audio_bytes
        )
        result = await orchestrator.transcribe_audio(
            audio_bytes=audio_bytes,
            filename=Path(audio.filename or "speech.webm").name[:80],
            content_type=content_type,
            preferred_language=preferred_language,
            speech_language=speech_language,
        )
        _dedup.complete(request_id, result)
        return result
    except Exception as exc:
        _dedup.release(request_id)
        _raise_provider_http_error(exc, "speech recognition")
        raise  # pragma: no cover


async def _enforce_and_record_guest_turn(request: Request, actor) -> None:
    settings = request.app.state.settings
    repo = request.app.state.repo
    if actor.is_guest and actor.guest_id:
        used = await repo.get_guest_turns(actor.guest_id)
        if used >= settings.guest_max_turns:
            raise HTTPException(
                status_code=403,
                detail=(
                    f"Guest preview limit ({settings.guest_max_turns} conversations/turns) reached. "
                    "Sign in or create a free account for higher limits, saved history, and AI visuals."
                ),
            )
        return

    if actor.user is not None:
        if actor.is_creator:
            return
        plan = normalize_plan_name(actor.user.plan)
        chat_limit, _ = get_plan_limits(settings, plan)
        _, used_today, _ = await repo.get_user_daily_usage(actor.user.id)
        if used_today >= chat_limit:
            raise HTTPException(
                status_code=429,
                detail=(
                    f"Daily chat limit ({chat_limit} turns/day) reached on your {plan.title()} plan. "
                    "Upgrade to Pro or Ultra in Plans for higher usage limits."
                ),
            )


async def _increment_guest_turn_if_applicable(request: Request, actor) -> None:
    repo = request.app.state.repo
    if actor.is_guest and actor.guest_id:
        await repo.increment_guest_turns(actor.guest_id)
    elif actor.user is not None:
        await repo.increment_user_daily_usage(actor.user.id, chat_delta=1)


@router.post("/api/voice/turn", response_model=TurnResponse)
async def voice_turn(
    request: Request,
    audio: UploadFile = File(...),
    conversation_id: Optional[str] = Form(default=None),
    preferred_language: PreferredLanguage = Form(default="auto"),
    speech_language: PreferredLanguage = Form(default="auto"),
    answer_mode: AnswerMode = Form(default="quick"),
    research_mode: bool = Form(default=False),
    use_memory: Optional[bool] = Form(default=None),
    request_id: Optional[str] = Form(default=None),
) -> TurnResponse:
    actor = await resolve_actor_from_request(request)
    await _enforce_and_record_guest_turn(request, actor)
    orchestrator = _get_orchestrator(request)
    settings = request.app.state.settings
    cached = _dedup.acquire(request_id)
    if cached is not None:
        return cached

    try:
        audio_bytes, content_type = await _validate_audio_upload(
            audio, settings.max_audio_bytes
        )
        result = await orchestrator.handle_voice_turn(
            audio_bytes=audio_bytes,
            filename=Path(audio.filename or "speech.webm").name[:80],
            content_type=content_type,
            conversation_id=conversation_id or None,
            preferred_language=preferred_language,
            speech_language=speech_language,
            answer_mode=answer_mode,
            research_mode=research_mode,
            use_memory=False if actor.is_guest else use_memory,
            user_id=actor.user_id,
        )
        await _increment_guest_turn_if_applicable(request, actor)
        _dedup.complete(request_id, result)
        return result
    except Exception as exc:
        _dedup.release(request_id)
        _raise_provider_http_error(exc, "voice turn")
        raise  # pragma: no cover


@router.post("/api/chat/turn", response_model=TurnResponse)
async def chat_turn(body: ChatTurnRequest, request: Request) -> TurnResponse:
    actor = await resolve_actor_from_request(request)
    await _enforce_and_record_guest_turn(request, actor)
    orchestrator = _get_orchestrator(request)
    settings = request.app.state.settings

    if len(body.message) > settings.max_text_chars:
        raise HTTPException(
            status_code=422,
            detail=f"Message exceeds {settings.max_text_chars} characters.",
        )

    cached = _dedup.acquire(body.request_id)
    if cached is not None:
        return cached

    try:
        result = await orchestrator.handle_text_turn(
            message=body.message,
            conversation_id=body.conversation_id,
            preferred_language=body.preferred_language,
            detected_input_language=body.detected_input_language,
            include_audio=body.include_audio,
            answer_mode=body.answer_mode,
            research_mode=body.research_mode,
            use_memory=False if actor.is_guest else body.use_memory,
            attachments=body.attachments,
            auto_visual_mode=False if actor.is_guest else body.auto_visual_mode,
            generate_image=False if actor.is_guest else body.generate_image,
            user_id=actor.user_id,
        )
        await _increment_guest_turn_if_applicable(request, actor)
        _dedup.complete(body.request_id, result)
        return result
    except Exception as exc:
        _dedup.release(body.request_id)
        _raise_provider_http_error(exc, "chat turn")
        raise  # pragma: no cover


@router.post("/api/chat/stream")
async def chat_stream(body: ChatTurnRequest, request: Request) -> StreamingResponse:
    actor = await resolve_actor_from_request(request)
    await _enforce_and_record_guest_turn(request, actor)
    orchestrator = _get_orchestrator(request)
    settings = request.app.state.settings

    if len(body.message) > settings.max_text_chars:
        raise HTTPException(
            status_code=422,
            detail=f"Message exceeds {settings.max_text_chars} characters.",
        )

    async def event_generator():
        try:
            async for evt in orchestrator.stream_text_turn(
                message=body.message,
                conversation_id=body.conversation_id,
                preferred_language=body.preferred_language,
                detected_input_language=body.detected_input_language,
                include_audio=body.include_audio,
                answer_mode=body.answer_mode,
                research_mode=body.research_mode,
                use_memory=False if actor.is_guest else body.use_memory,
                attachments=body.attachments,
                auto_visual_mode=False if actor.is_guest else body.auto_visual_mode,
                generate_image=False if actor.is_guest else body.generate_image,
                user_id=actor.user_id,
            ):
                event_name = evt["event"]
                if event_name == "done":
                    await _increment_guest_turn_if_applicable(request, actor)
                payload = json.dumps(evt["data"], ensure_ascii=False)
                yield f"event: {event_name}\ndata: {payload}\n\n"
        except ProviderTimeoutError:
            err = json.dumps(
                {"status": 504, "detail": "The AI provider timed out. Please try again."}
            )
            yield f"event: error\ndata: {err}\n\n"
        except ProviderError:
            err = json.dumps(
                {"status": 502, "detail": "The AI provider could not complete your request right now."}
            )
            yield f"event: error\ndata: {err}\n\n"
        except Exception as exc:
            logger.exception("Stream turn failed: %s", exc)
            err = json.dumps(
                {"status": 502, "detail": "Unable to stream response right now. Please try again."}
            )
            yield f"event: error\ndata: {err}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
