"""Core voice and text turn orchestration service."""

import asyncio
import base64
import inspect
import logging
import re
import time
from typing import Any, AsyncIterator, Awaitable, Optional, TypeVar
import httpx

from app.api.images import (
    SAFE_IMAGE_NAME_RE,
    generate_and_store_images,
    resolve_image_upload_dir,
)
from app.config import Settings
from app.db.repository import ConversationRepository
from app.models.schemas import (
    AnswerMode,
    GeneratedImageRecord,
    ImageAttachment,
    PerformanceMetrics,
    PreferredLanguage,
    TranscribeResponse,
    TurnResponse,
)
from app.providers.base import (
    ImageGenerationProvider,
    LLMGenerationResult,
    LLMProvider,
    ProviderError,
    ProviderTimeoutError,
    STTProvider,
    SearchProvider,
    TTSProvider,
)
from app.providers.search.utils import execute_web_search_tool
from app.services.entitlements import enforce_image_entitlement
from app.services.plans import normalize_plan_name
from app.services.intelligence import (
    build_action_card,
    build_history_followups,
    detect_action_card_type,
    extract_memory_candidate,
)
from app.services.prompts import (
    classify_query_intent,
    craft_image_prompt,
    detect_image_generation_intent,
    detect_response_language,
    get_clarification_message,
    resolve_turn_language,
    trim_history_to_budget,
)

SENTENCE_SPLIT_RE = re.compile(r"([.!?।]+(?:\s+|$)|\n+)")

logger = logging.getLogger(__name__)
T = TypeVar("T")


class TurnOrchestrator:
    """Coordinates STT -> clarity check -> history -> LLM/Search -> TTS -> SQLite."""

    def __init__(
        self,
        settings: Settings,
        repo: ConversationRepository,
        stt: STTProvider,
        llm: LLMProvider,
        tts: Optional[TTSProvider] = None,
        search: Optional[SearchProvider] = None,
        image: Optional[ImageGenerationProvider] = None,
    ) -> None:
        self.settings = settings
        self.repo = repo
        self.stt = stt
        self.llm = llm
        self.tts = tts
        self.search = search
        self.image = image

    async def _ensure_conversation(
        self,
        conversation_id: Optional[str],
        preferred_language: PreferredLanguage,
        user_id: Optional[str] = None,
    ) -> str:
        if conversation_id:
            existing = await self.repo.get_conversation(conversation_id, user_id=user_id)
            if existing is not None:
                if existing.preferred_language != preferred_language:
                    await self.repo.update_preferred_language(
                        conversation_id, preferred_language
                    )
                return existing.id
        created = await self.repo.create_conversation(
            title="New Conversation",
            preferred_language=preferred_language,
            user_id=user_id,
        )
        return created.id

    async def _run_with_timeout(self, coro: Awaitable[T], stage: str) -> T:
        try:
            return await asyncio.wait_for(
                coro, timeout=self.settings.provider_timeout_seconds
            )
        except (asyncio.TimeoutError, TimeoutError, httpx.TimeoutException) as exc:
            logger.warning("%s provider timed out: %s", stage, exc)
            raise ProviderTimeoutError(
                f"{stage} provider timed out after {self.settings.provider_timeout_seconds}s."
            ) from exc
        except ProviderError:
            raise
        except Exception as exc:
            logger.exception("%s provider failed: %s", stage, exc)
            raise ProviderError(f"{stage} provider failed.") from exc

    async def _load_vision_images(
        self,
        conv_id: str,
        attachments: Optional[list[ImageAttachment]] = None,
    ) -> list[tuple[bytes, str]]:
        """Read validated uploaded image bytes from disk for the LLM vision call."""
        upload_dir = resolve_image_upload_dir(self.settings).resolve()
        selected: list[ImageAttachment] = list(attachments or [])
        if not selected:
            # Allow follow-up questions in the same session to reference the most recent attached image(s)
            selected = await self.repo.get_recent_user_attachments(conv_id, max_images=2)

        seen: set[str] = set()
        results: list[tuple[bytes, str]] = []
        for att in selected[: self.settings.max_images_per_turn]:
            if att.stored_name in seen or not SAFE_IMAGE_NAME_RE.match(att.stored_name):
                continue
            seen.add(att.stored_name)
            path = (upload_dir / att.stored_name).resolve()
            if path.parent != upload_dir or not path.is_file():
                continue
            try:
                raw = await asyncio.to_thread(path.read_bytes)
            except OSError:
                continue
            if raw:
                results.append((raw, att.mime_type))
        return results

    async def _synthesize_raw(
        self, text: str, language: str
    ) -> tuple[Optional[bytes], Optional[str], Optional[str]]:
        if self.tts is None or not text.strip():
            return None, None, None
        try:
            result = await asyncio.wait_for(
                self.tts.synthesize(text=text, language=language),
                timeout=min(self.settings.provider_timeout_seconds, 15.0),
            )
        except Exception as exc:
            logger.warning("TTS synthesis skipped after error/timeout: %s", exc)
            return None, None, None
        if result is None or not result.audio_bytes:
            return None, None, None
        return result.audio_bytes, result.mime_type, result.voice_used

    async def _synthesize_base64(
        self, text: str, language: str
    ) -> tuple[Optional[str], Optional[str], Optional[str]]:
        raw_bytes, mime, voice = await self._synthesize_raw(text, language)
        if not raw_bytes:
            return None, None, None
        encoded = base64.b64encode(raw_bytes).decode("ascii")
        return encoded, mime, voice

    async def transcribe_audio(
        self,
        audio_bytes: bytes,
        filename: str,
        content_type: str,
        preferred_language: PreferredLanguage = "auto",
        speech_language: PreferredLanguage = "auto",
    ) -> TranscribeResponse:
        if len(audio_bytes) < self.settings.min_audio_bytes:
            msg, lang = get_clarification_message(preferred_language, None)
            return TranscribeResponse(
                transcript="",
                detected_language="unknown",
                confidence=0.0,
                is_clear=False,
                reason="audio_too_short",
                clarification_message=msg,
                clarification_language=lang,
                provider=self.stt.name,
            )

        transcription = await self._run_with_timeout(
            self.stt.transcribe(
                audio_bytes=audio_bytes,
                filename=filename,
                content_type=content_type,
                language_hint=speech_language,
            ),
            stage="STT",
        )

        clean_text = transcription.text.strip()
        if not transcription.is_clear or not clean_text:
            msg, lang = get_clarification_message(
                preferred_language, transcription.detected_language
            )
            return TranscribeResponse(
                transcript="",
                detected_language=transcription.detected_language,
                confidence=transcription.confidence,
                is_clear=False,
                reason=transcription.reason or "low_speech_clarity",
                clarification_message=msg,
                clarification_language=lang,
                provider=self.stt.name,
            )

        word_tokens = list(transcription.word_confidences or [])
        if not word_tokens and clean_text:
            from app.models.schemas import WordConfidence

            rounded = round(max(0.0, min(1.0, transcription.confidence)), 3)
            word_tokens = [
                WordConfidence(word=tok, confidence=rounded)
                for tok in clean_text.split()
            ]

        return TranscribeResponse(
            transcript=clean_text,
            detected_language=transcription.detected_language,
            confidence=transcription.confidence,
            is_clear=True,
            reason=None,
            clarification_message=None,
            clarification_language=None,
            provider=self.stt.name,
            word_confidences=word_tokens,
        )

    async def _allow_turn_image_generation(self, user_id: Optional[str]) -> tuple[bool, Optional[str]]:
        if not user_id or self.image is None:
            return True, None
        allowed, err_detail, _ = await enforce_image_entitlement(
            self.settings,
            self.repo,
            user_id=user_id,
        )
        return allowed, err_detail

    @staticmethod
    def _filter_supported_kwargs(fn: Any, kwargs: dict[str, Any]) -> dict[str, Any]:
        """Keep mock/legacy LLM adapters compatible while forwarding Universal Voice Intelligence kwargs."""
        try:
            sig = inspect.signature(fn)
            if any(
                p.kind == inspect.Parameter.VAR_KEYWORD
                for p in sig.parameters.values()
            ):
                return kwargs
            allowed = set(sig.parameters.keys())
            return {k: v for k, v in kwargs.items() if k in allowed}
        except (TypeError, ValueError):
            return kwargs

    async def handle_voice_turn(
        self,
        audio_bytes: bytes,
        filename: str,
        content_type: str,
        conversation_id: Optional[str] = None,
        preferred_language: PreferredLanguage = "auto",
        speech_language: PreferredLanguage = "auto",
        answer_mode: AnswerMode = "quick",
        research_mode: bool = False,
        use_memory: Optional[bool] = None,
        user_id: Optional[str] = None,
    ) -> TurnResponse:
        is_new_conv = not bool(conversation_id)
        conv_id = await self._ensure_conversation(
            conversation_id, preferred_language, user_id=user_id
        )

        try:
            stt_res = await self.transcribe_audio(
                audio_bytes=audio_bytes,
                filename=filename,
                content_type=content_type,
                preferred_language=preferred_language,
                speech_language=speech_language,
            )

            if not stt_res.is_clear or not stt_res.transcript:
                return await self._clarification_response(
                    conv_id=conv_id,
                    preferred_language=preferred_language,
                    detected_hint=stt_res.detected_language,
                    reason=stt_res.reason or "low_speech_clarity",
                )

            return await self._complete_turn(
                conv_id=conv_id,
                user_text=stt_res.transcript,
                detected_input_language=stt_res.detected_language,
                preferred_language=preferred_language,
                include_audio=True,
                answer_mode=answer_mode,
                research_mode=research_mode,
                use_memory=use_memory,
                user_id=user_id,
            )
        except Exception:
            if is_new_conv:
                await self._cleanup_empty_conversation(conv_id, user_id=user_id)
            raise

    async def _cleanup_empty_conversation(
        self, conv_id: str, user_id: Optional[str] = None
    ) -> None:
        try:
            existing = await self.repo.get_conversation(conv_id, user_id=user_id)
            if existing is not None and len(existing.messages) == 0:
                await self.repo.delete_conversation(conv_id, user_id=user_id)
        except Exception:
            pass

    async def handle_text_turn(
        self,
        message: str,
        conversation_id: Optional[str] = None,
        preferred_language: PreferredLanguage = "auto",
        detected_input_language: Optional[str] = None,
        include_audio: bool = True,
        answer_mode: AnswerMode = "quick",
        research_mode: bool = False,
        use_memory: Optional[bool] = None,
        attachments: Optional[list[ImageAttachment]] = None,
        auto_visual_mode: bool = True,
        generate_image: Optional[bool] = None,
        user_id: Optional[str] = None,
    ) -> TurnResponse:
        is_new_conv = not bool(conversation_id)
        conv_id = await self._ensure_conversation(
            conversation_id, preferred_language, user_id=user_id
        )
        try:
            clean_msg = message.strip()
            if not clean_msg:
                return await self._clarification_response(
                    conv_id=conv_id,
                    preferred_language=preferred_language,
                    detected_hint=None,
                    reason="empty_message",
                )

            return await self._complete_turn(
                conv_id=conv_id,
                user_text=clean_msg,
                detected_input_language=detected_input_language or "auto",
                preferred_language=preferred_language,
                include_audio=include_audio,
                answer_mode=answer_mode,
                research_mode=research_mode,
                use_memory=use_memory,
                attachments=attachments,
                auto_visual_mode=auto_visual_mode,
                generate_image=generate_image,
                user_id=user_id,
            )
        except Exception:
            if is_new_conv:
                await self._cleanup_empty_conversation(conv_id, user_id=user_id)
            raise

    async def _clarification_response(
        self,
        conv_id: str,
        preferred_language: PreferredLanguage,
        detected_hint: Optional[str],
        reason: str,
    ) -> TurnResponse:
        msg, lang = get_clarification_message(preferred_language, detected_hint)
        audio_b64, audio_mime, voice_used = await self._synthesize_base64(msg, lang)
        return TurnResponse(
            conversation_id=conv_id,
            user_message_id="",
            assistant_message_id="",
            transcript="",
            detected_input_language=detected_hint or "unknown",
            reply_text=msg,
            response_language=lang,
            knowledge_basis="clarification",
            used_web_search=False,
            search_query=None,
            sources=[],
            audio_base64=audio_b64,
            audio_mime_type=audio_mime,
            voice_used=voice_used,
            needs_clarification=True,
            clarity_reason=reason,
        )

    async def _prepare_turn_context(
        self,
        conv_id: str,
        user_text: str,
        detected_input_language: str,
        preferred_language: PreferredLanguage,
        use_memory: Optional[bool] = None,
        answer_mode: AnswerMode = "quick",
        user_id: Optional[str] = None,
    ) -> tuple[list[dict[str, str]], str, bool, Optional[str], list[str], Optional[str]]:
        turn_limit = (
            self.settings.quick_history_turns
            if answer_mode == "quick"
            else self.settings.history_context_turns
        )
        char_budget = (
            self.settings.quick_max_history_chars
            if answer_mode == "quick"
            else self.settings.max_history_chars
        )

        # Execute independent SQLite reads concurrently instead of 4 serial round-trips
        async def _get_mem_flag() -> bool:
            return (
                use_memory
                if use_memory is not None
                else await self.repo.get_memory_enabled()
            )

        raw_history, last_lang, mem_enabled, saved_memories = await asyncio.gather(
            self.repo.get_recent_messages(conv_id, limit=turn_limit),
            self.repo.get_last_assistant_language(conv_id),
            _get_mem_flag(),
            self.repo.list_memories(limit=15, user_id=user_id),
        )

        history = trim_history_to_budget(raw_history, max_chars=char_budget)
        target_lang, is_pure_switch, switched_lang = resolve_turn_language(
            user_message=user_text,
            preferred_language=preferred_language,
            last_assistant_language=last_lang,
            detected_input_language=detected_input_language,
        )
        if switched_lang in ("en", "hi", "mr"):
            await self.repo.update_preferred_language(conv_id, switched_lang)  # type: ignore[arg-type]

        existing_texts = [m.content for m in saved_memories]
        memory_context = existing_texts[:8] if mem_enabled else []
        memory_suggestion = extract_memory_candidate(user_text, existing_texts)
        return (
            history,
            target_lang,
            is_pure_switch,
            switched_lang,
            memory_context,
            memory_suggestion,
        )

    async def _persist_and_build_response(
        self,
        conv_id: str,
        user_text: str,
        detected_input_language: str,
        history: list[dict[str, str]],
        llm_result: LLMGenerationResult,
        switched_lang: Optional[str],
        include_audio: bool,
        answer_mode: AnswerMode = "quick",
        research_mode: bool = False,
        memory_used: bool = False,
        memory_suggestion: Optional[str] = None,
        prebuilt_audio: Optional[tuple[Optional[str], Optional[str], Optional[str]]] = None,
        metrics: Optional[PerformanceMetrics] = None,
        attachments: Optional[list[ImageAttachment]] = None,
        generated_images: Optional[list[GeneratedImageRecord]] = None,
        image_generation_pending: bool = False,
        pending_image_prompt: Optional[str] = None,
    ) -> TurnResponse:
        card_type = detect_action_card_type(
            user_message=user_text,
            reply_text=llm_result.reply_text,
            used_web_search=llm_result.used_web_search,
            research_mode=research_mode,
            answer_mode=answer_mode,
        )
        action_card = build_action_card(
            card_type=card_type,
            user_message=user_text,
            reply_text=llm_result.reply_text,
            sources=llm_result.sources,
        )
        follow_up_questions = build_history_followups(
            user_message=user_text,
            history=history,
            language=llm_result.response_language,
            card_type=card_type,
            sources=llm_result.sources,
        )

        # Persist user message + title update concurrently, then assistant message to guarantee strict chronological order
        user_record, _ = await asyncio.gather(
            self.repo.add_message(
                conversation_id=conv_id,
                role="user",
                content=user_text,
                language=detected_input_language,
                attachments=attachments,
            ),
            self.repo.update_title_if_default(conv_id, user_text),
        )
        assistant_record = await self.repo.add_message(
            conversation_id=conv_id,
            role="assistant",
            content=llm_result.reply_text,
            language=llm_result.response_language,
            knowledge_basis=llm_result.knowledge_basis,
            search_query=llm_result.search_query,
            sources=llm_result.sources,
            answer_mode=answer_mode,
            research_mode=research_mode,
            action_card=action_card,
            follow_up_questions=follow_up_questions,
            generated_images=generated_images,
        )

        audio_b64: Optional[str] = None
        audio_mime: Optional[str] = None
        voice_used: Optional[str] = None
        if prebuilt_audio is not None:
            audio_b64, audio_mime, voice_used = prebuilt_audio
        elif include_audio:
            audio_b64, audio_mime, voice_used = await self._synthesize_base64(
                llm_result.reply_text, llm_result.response_language
            )

        return TurnResponse(
            conversation_id=conv_id,
            user_message_id=user_record.id,
            assistant_message_id=assistant_record.id,
            transcript=user_text,
            detected_input_language=detected_input_language,
            reply_text=llm_result.reply_text,
            response_language=llm_result.response_language,
            effective_language=llm_result.response_language,
            switched_language=switched_lang,
            knowledge_basis=llm_result.knowledge_basis,
            used_web_search=llm_result.used_web_search,
            search_status=llm_result.search_status,
            search_query=llm_result.search_query,
            sources=llm_result.sources,
            answer_mode=answer_mode,
            research_mode=research_mode,
            action_card=action_card,
            follow_up_questions=follow_up_questions,
            memory_suggestion=memory_suggestion,
            memory_used=memory_used,
            audio_base64=audio_b64,
            audio_mime_type=audio_mime,
            voice_used=voice_used,
            needs_clarification=False,
            clarity_reason=None,
            user_attachments=attachments or [],
            generated_images=generated_images or [],
            image_generation_pending=image_generation_pending,
            pending_image_prompt=pending_image_prompt,
            metrics=metrics,
        )

    async def _complete_turn(
        self,
        conv_id: str,
        user_text: str,
        detected_input_language: str,
        preferred_language: PreferredLanguage,
        include_audio: bool,
        answer_mode: AnswerMode = "quick",
        research_mode: bool = False,
        use_memory: Optional[bool] = None,
        attachments: Optional[list[ImageAttachment]] = None,
        auto_visual_mode: bool = True,
        generate_image: Optional[bool] = None,
        user_id: Optional[str] = None,
    ) -> TurnResponse:
        t_total_start = time.perf_counter()
        should_gen, is_explicit, img_prompt, img_caption = detect_image_generation_intent(
            user_text,
            auto_visual_mode=auto_visual_mode,
            has_user_attachments=bool(attachments),
        )
        if generate_image is True and not should_gen:
            should_gen = True
            img_prompt, img_caption = craft_image_prompt(user_text, explicit=True)
        elif generate_image is False:
            should_gen = False

        route_intent = classify_query_intent(user_text, research_mode=research_mode)
        if (attachments or should_gen) and route_intent == "direct":
            route_intent = "knowledge"
        t_ctx_start = time.perf_counter()

        prefetched_search = None
        search_ms = 0.0
        if route_intent == "current_research" and self.search is not None:
            search_query = " ".join(user_text.strip().split())[:220]

            async def _run_search_timed():
                ts0 = time.perf_counter()
                res = await execute_web_search_tool(self.search, search_query, max_results=5)
                return res, (time.perf_counter() - ts0) * 1000.0

            ctx_res, (srch_tuple, s_ms) = await asyncio.gather(
                self._prepare_turn_context(
                    conv_id,
                    user_text,
                    detected_input_language,
                    preferred_language,
                    use_memory=use_memory,
                    answer_mode=answer_mode,
                    user_id=user_id,
                ),
                _run_search_timed(),
            )
            search_ms = s_ms
            prefetched_search = (search_query, srch_tuple[0], srch_tuple[1], srch_tuple[2])
        else:
            ctx_res = await self._prepare_turn_context(
                conv_id,
                user_text,
                detected_input_language,
                preferred_language,
                use_memory=use_memory,
                answer_mode=answer_mode,
                user_id=user_id,
            )

        context_ms = (time.perf_counter() - t_ctx_start) * 1000.0
        (
            history,
            target_lang,
            is_pure_switch,
            switched_lang,
            memory_context,
            memory_suggestion,
        ) = ctx_res

        vision_images = await self._load_vision_images(conv_id, attachments)
        visual_caption_hint = (
            img_caption if (should_gen and self.image is not None) else None
        )
        kwargs: dict[str, Any] = {
            "user_message": user_text,
            "history": history,
            "preferred_language": target_lang,
            "detected_input_language": detected_input_language,
            "search_provider": self.search,
            "answer_mode": answer_mode,
            "research_mode": research_mode,
            "memory_context": memory_context,
            "route_intent": route_intent,
            "prefetched_search": prefetched_search,
            "images": vision_images or None,
            "visual_generation_caption": visual_caption_hint,
        }
        if is_pure_switch:
            kwargs["is_language_switch_only"] = True

        image_task: Optional[asyncio.Task[list[GeneratedImageRecord]]] = None
        img_quota_ok, _ = await self._allow_turn_image_generation(user_id)
        if should_gen and self.image is not None and img_quota_ok:
            image_task = asyncio.create_task(
                generate_and_store_images(
                    image_provider=self.image,
                    settings=self.settings,
                    prompt=img_prompt,
                    caption=img_caption,
                    count=1,
                    aspect_ratio="16:9",
                )
            )

        t_llm = time.perf_counter()
        filtered_kwargs = self._filter_supported_kwargs(self.llm.generate_reply, kwargs)
        llm_result = await self._run_with_timeout(
            self.llm.generate_reply(**filtered_kwargs),
            stage="LLM",
        )
        llm_total_ms = (time.perf_counter() - t_llm) * 1000.0

        generated_images: list[GeneratedImageRecord] = []
        if image_task is not None:
            try:
                generated_images = await image_task
                if user_id and generated_images:
                    await self.repo.increment_user_daily_usage(
                        user_id, image_delta=len(generated_images)
                    )
            except Exception as exc:
                logger.warning("Background visual generation skipped on error: %s", exc)
                generated_images = []

        t_tts = time.perf_counter()
        audio_tuple = (
            await self._synthesize_base64(llm_result.reply_text, llm_result.response_language)
            if include_audio
            else (None, None, None)
        )
        tts_total_ms = (time.perf_counter() - t_tts) * 1000.0 if include_audio else 0.0
        total_ms = (time.perf_counter() - t_total_start) * 1000.0

        metrics = PerformanceMetrics(
            route=route_intent,
            context_ms=round(context_ms, 1),
            search_ms=round(search_ms, 1),
            llm_ttft_ms=round(llm_total_ms, 1),
            llm_total_ms=round(llm_total_ms, 1),
            tts_startup_ms=round(tts_total_ms, 1),
            tts_total_ms=round(tts_total_ms, 1),
            total_ms=round(total_ms, 1),
        )
        if self.settings.app_env == "development":
            logger.info(
                "[Perf] turn route=%s mode=%s ctx=%.0fms search=%.0fms llm=%.0fms tts=%.0fms total=%.0fms",
                route_intent,
                answer_mode,
                context_ms,
                search_ms,
                llm_total_ms,
                tts_total_ms,
                total_ms,
            )

        return await self._persist_and_build_response(
            conv_id=conv_id,
            user_text=user_text,
            detected_input_language=detected_input_language,
            history=history,
            llm_result=llm_result,
            switched_lang=switched_lang,
            include_audio=include_audio,
            answer_mode=answer_mode,
            research_mode=research_mode,
            memory_used=bool(memory_context),
            memory_suggestion=memory_suggestion,
            prebuilt_audio=audio_tuple,
            metrics=metrics,
            attachments=attachments,
            generated_images=generated_images,
        )

    @staticmethod
    def _pop_complete_sentence(buffer: str, min_chars: int = 20) -> tuple[Optional[str], str]:
        """Extract the next speakable sentence from streaming LLM output if complete."""
        matches = list(SENTENCE_SPLIT_RE.finditer(buffer))
        for match in matches:
            end_idx = match.end()
            candidate = buffer[:end_idx].strip()
            if len(candidate) >= min_chars:
                return candidate, buffer[end_idx:]
        return None, buffer

    async def stream_text_turn(
        self,
        message: str,
        conversation_id: Optional[str] = None,
        preferred_language: PreferredLanguage = "auto",
        detected_input_language: Optional[str] = None,
        include_audio: bool = True,
        answer_mode: AnswerMode = "quick",
        research_mode: bool = False,
        use_memory: Optional[bool] = None,
        attachments: Optional[list[ImageAttachment]] = None,
        auto_visual_mode: bool = True,
        generate_image: Optional[bool] = None,
        user_id: Optional[str] = None,
    ) -> AsyncIterator[dict[str, Any]]:
        """Stream status, text deltas, incremental TTS audio sentences, and final TurnResponse."""
        t_start = time.perf_counter()
        conv_id = await self._ensure_conversation(
            conversation_id, preferred_language, user_id=user_id
        )
        clean_msg = message.strip()
        if not clean_msg:
            clarification = await self._clarification_response(
                conv_id=conv_id,
                preferred_language=preferred_language,
                detected_hint=None,
                reason="empty_message",
            )
            yield {"event": "done", "data": clarification.model_dump()}
            return

        detected_in = detected_input_language or "auto"
        should_gen, is_explicit, img_prompt, img_caption = detect_image_generation_intent(
            clean_msg,
            auto_visual_mode=auto_visual_mode,
            has_user_attachments=bool(attachments),
        )
        if generate_image is True and not should_gen:
            should_gen = True
            img_prompt, img_caption = craft_image_prompt(clean_msg, explicit=True)
        elif generate_image is False:
            should_gen = False

        route_intent = classify_query_intent(clean_msg, research_mode=research_mode)
        if (attachments or should_gen) and route_intent == "direct":
            route_intent = "knowledge"
        t_ctx = time.perf_counter()

        prefetched_search = None
        search_ms = 0.0
        if route_intent == "current_research" and self.search is not None:
            search_query = " ".join(clean_msg.split())[:220]
            yield {"event": "status", "data": {"stage": "searching", "query": search_query}}

            async def _run_stream_search():
                ts0 = time.perf_counter()
                res = await execute_web_search_tool(self.search, search_query, max_results=5)
                return res, (time.perf_counter() - ts0) * 1000.0

            ctx_res, (srch_tuple, s_ms) = await asyncio.gather(
                self._prepare_turn_context(
                    conv_id,
                    clean_msg,
                    detected_in,
                    preferred_language,
                    use_memory=use_memory,
                    answer_mode=answer_mode,
                    user_id=user_id,
                ),
                _run_stream_search(),
            )
            search_ms = s_ms
            prefetched_search = (search_query, srch_tuple[0], srch_tuple[1], srch_tuple[2])
        else:
            ctx_res = await self._prepare_turn_context(
                conv_id,
                clean_msg,
                detected_in,
                preferred_language,
                use_memory=use_memory,
                answer_mode=answer_mode,
                user_id=user_id,
            )

        context_ms = (time.perf_counter() - t_ctx) * 1000.0
        (
            history,
            target_lang,
            is_pure_switch,
            switched_lang,
            memory_context,
            memory_suggestion,
        ) = ctx_res

        yield {"event": "status", "data": {"stage": "thinking"}}

        vision_images = await self._load_vision_images(conv_id, attachments)
        img_quota_ok, img_quota_msg = await self._allow_turn_image_generation(user_id)
        visual_caption_hint = (
            img_caption if (should_gen and self.image is not None and img_quota_ok) else None
        )
        image_task: Optional[asyncio.Task[list[GeneratedImageRecord]]] = None
        if should_gen and self.image is not None and img_quota_ok:
            image_task = asyncio.create_task(
                generate_and_store_images(
                    image_provider=self.image,
                    settings=self.settings,
                    prompt=img_prompt,
                    caption=img_caption,
                    count=1,
                    aspect_ratio="16:9",
                )
            )

        stream_fn = getattr(self.llm, "generate_reply_stream", None)
        llm_result: Optional[LLMGenerationResult] = None
        llm_ttft_ms = 0.0
        llm_total_ms = 0.0

        if callable(stream_fn):
            stream_kwargs = self._filter_supported_kwargs(
                stream_fn,
                {
                    "user_message": clean_msg,
                    "history": history,
                    "preferred_language": target_lang,
                    "detected_input_language": detected_in,
                    "search_provider": self.search,
                    "is_language_switch_only": is_pure_switch,
                    "answer_mode": answer_mode,
                    "research_mode": research_mode,
                    "memory_context": memory_context,
                    "route_intent": route_intent,
                    "prefetched_search": prefetched_search,
                    "images": vision_images or None,
                    "visual_generation_caption": visual_caption_hint,
                },
            )
            async for item in stream_fn(**stream_kwargs):
                kind = item.get("type")
                if kind == "status":
                    yield {
                        "event": "status",
                        "data": {
                            "stage": item.get("stage", "thinking"),
                            "query": item.get("query"),
                        },
                    }
                elif kind == "delta":
                    delta_text = item.get("text", "")
                    if delta_text:
                        yield {"event": "delta", "data": {"text": delta_text}}
                elif kind == "result":
                    llm_result = item["result"]
                    search_ms = max(search_ms, float(item.get("search_ms", 0.0)))
                    llm_ttft_ms = float(item.get("llm_ttft_ms", 0.0))
                    llm_total_ms = float(item.get("llm_total_ms", 0.0))
        else:
            t_llm_fb = time.perf_counter()
            kwargs: dict[str, Any] = {
                "user_message": clean_msg,
                "history": history,
                "preferred_language": target_lang,
                "detected_input_language": detected_in,
                "search_provider": self.search,
                "answer_mode": answer_mode,
                "research_mode": research_mode,
                "memory_context": memory_context,
                "route_intent": route_intent,
                "prefetched_search": prefetched_search,
                "images": vision_images or None,
                "visual_generation_caption": visual_caption_hint,
            }
            if is_pure_switch:
                kwargs["is_language_switch_only"] = True
            filtered_kwargs = self._filter_supported_kwargs(self.llm.generate_reply, kwargs)
            llm_result = await self._run_with_timeout(
                self.llm.generate_reply(**filtered_kwargs),
                stage="LLM",
            )
            llm_total_ms = (time.perf_counter() - t_llm_fb) * 1000.0
            llm_ttft_ms = llm_total_ms
            yield {"event": "delta", "data": {"text": llm_result.reply_text}}

        if llm_result is None:
            raise ProviderError("Streaming ended without a final response.")

        # Emit completed text card & metadata IMMEDIATELY without stalling for remote TTS
        pre_tts_metrics = PerformanceMetrics(
            route=route_intent,
            context_ms=round(context_ms, 1),
            search_ms=round(search_ms, 1),
            llm_ttft_ms=round(llm_ttft_ms, 1),
            llm_total_ms=round(llm_total_ms, 1),
            tts_startup_ms=0.0,
            tts_total_ms=0.0,
            total_ms=round((time.perf_counter() - t_start) * 1000.0, 1),
        )
        turn_resp = await self._persist_and_build_response(
            conv_id=conv_id,
            user_text=clean_msg,
            detected_input_language=detected_in,
            history=history,
            llm_result=llm_result,
            switched_lang=switched_lang,
            include_audio=False,
            answer_mode=answer_mode,
            research_mode=research_mode,
            memory_used=bool(memory_context),
            memory_suggestion=memory_suggestion,
            prebuilt_audio=None,
            metrics=pre_tts_metrics,
            attachments=attachments,
            image_generation_pending=image_task is not None,
            pending_image_prompt=img_caption if image_task is not None else None,
        )
        yield {"event": "text_done", "data": turn_resp.model_dump()}

        # Single optimal TTS synthesis after text finishes (avoids slow multi-WebSocket contention)
        tts_startup_ms = 0.0
        tts_total_ms = 0.0
        if include_audio and self.tts is not None:
            t_tts_s = time.perf_counter()
            audio_b64, audio_mime, voice_used = await self._synthesize_base64(
                llm_result.reply_text, llm_result.response_language
            )
            tts_total_ms = (time.perf_counter() - t_tts_s) * 1000.0
            if audio_b64:
                tts_startup_ms = (time.perf_counter() - t_start) * 1000.0
                yield {
                    "event": "audio",
                    "data": {
                        "seq": 0,
                        "audio_base64": audio_b64,
                        "audio_mime_type": audio_mime or "audio/mpeg",
                        "voice_used": voice_used or "",
                    },
                }
                turn_resp.audio_base64 = audio_b64
                turn_resp.audio_mime_type = audio_mime
                turn_resp.voice_used = voice_used

        # Collect concurrent generated image(s) cleanly and persist onto the assistant message row
        if image_task is not None:
            try:
                generated_images = await image_task
                turn_resp.image_generation_pending = False
                if generated_images and turn_resp.assistant_message_id:
                    stored_imgs = await self.repo.save_message_generated_images(
                        message_id=turn_resp.assistant_message_id,
                        new_images=generated_images,
                        replace=True,
                    )
                    if user_id:
                        await self.repo.increment_user_daily_usage(
                            user_id, image_delta=len(stored_imgs)
                        )
                    turn_resp.generated_images = stored_imgs
                    yield {
                        "event": "image_done",
                        "data": {
                            "assistant_message_id": turn_resp.assistant_message_id,
                            "images": [g.model_dump() for g in stored_imgs],
                        },
                    }
            except ProviderTimeoutError:
                turn_resp.image_generation_pending = False
                yield {
                    "event": "image_error",
                    "data": {
                        "assistant_message_id": turn_resp.assistant_message_id,
                        "detail": "Image generation timed out. Click Generate Image below to retry.",
                        "prompt": img_prompt,
                    },
                }
            except ProviderError as exc:
                turn_resp.image_generation_pending = False
                yield {
                    "event": "image_error",
                    "data": {
                        "assistant_message_id": turn_resp.assistant_message_id,
                        "detail": str(exc),
                        "prompt": img_prompt,
                    },
                }
            except Exception:
                turn_resp.image_generation_pending = False
                yield {
                    "event": "image_error",
                    "data": {
                        "assistant_message_id": turn_resp.assistant_message_id,
                        "detail": "Could not generate image right now. Try regenerating below.",
                        "prompt": img_prompt,
                    },
                }
        elif should_gen and not img_quota_ok and is_explicit and img_quota_msg:
            yield {
                "event": "image_error",
                "data": {
                    "assistant_message_id": turn_resp.assistant_message_id,
                    "detail": img_quota_msg,
                    "prompt": img_prompt,
                },
            }
        elif should_gen and is_explicit and self.image is None:
            yield {
                "event": "image_error",
                "data": {
                    "assistant_message_id": turn_resp.assistant_message_id,
                    "detail": "AI image generation is not configured yet. Set GEMINI_API_KEY (or IMAGE_PROVIDER) in backend/.env.",
                    "prompt": img_prompt,
                },
            }

        total_ms = (time.perf_counter() - t_start) * 1000.0
        turn_resp.metrics = PerformanceMetrics(
            route=route_intent,
            context_ms=round(context_ms, 1),
            search_ms=round(search_ms, 1),
            llm_ttft_ms=round(llm_ttft_ms, 1),
            llm_total_ms=round(llm_total_ms, 1),
            tts_startup_ms=round(tts_startup_ms, 1),
            tts_total_ms=round(tts_total_ms, 1),
            total_ms=round(total_ms, 1),
        )
        if self.settings.app_env == "development":
            logger.info(
                "[Perf] stream route=%s mode=%s ctx=%.0fms search=%.0fms ttft=%.0fms llm=%.0fms text_ready=%.0fms tts=%.0fms total=%.0fms",
                route_intent,
                answer_mode,
                context_ms,
                search_ms,
                llm_ttft_ms,
                llm_total_ms,
                pre_tts_metrics.total_ms,
                tts_total_ms,
                total_ms,
            )
        yield {"event": "done", "data": turn_resp.model_dump()}
