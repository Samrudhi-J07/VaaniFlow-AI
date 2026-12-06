"""Google Gemini LLM adapter with native function-calling web search, token limits, and retry recovery."""

import asyncio
import json
import logging
import time
from typing import Any, AsyncIterator, Optional
from google import genai
from google.genai import types

from app.models.schemas import SearchSource, SearchStatus
from app.providers.base import (
    LLMGenerationResult,
    ProviderError,
    ProviderTimeoutError,
    SearchProvider,
    TokenUsage,
)
from app.providers.search.utils import execute_web_search_tool
from app.services.prompts import build_system_prompt, detect_response_language

logger = logging.getLogger(__name__)


WEB_SEARCH_TOOL = types.Tool(
    function_declarations=[
        types.FunctionDeclaration(
            name="web_search",
            description=(
                "Search the live web ONLY when current or time-sensitive information is needed "
                "(latest AI news, current weather, upcoming events, current internships, recent "
                "research, latest technology updates, current prices, or recent public info). "
                "Do NOT use for stable general knowledge, math, coding help, or casual conversation."
            ),
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Focused web search query.",
                    }
                },
                "required": ["query"],
            },
        )
    ]
)


def _is_transient_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    non_retryable = ("400", "401", "403", "invalid argument", "api key", "permission")
    if any(token in msg for token in non_retryable):
        return False
    retryable = ("429", "500", "502", "503", "504", "unavailable", "rate limit", "connection", "high demand")
    return any(token in msg for token in retryable)


def _is_fallback_eligible(exc: Exception) -> bool:
    msg = str(exc).lower()
    non_fallback = ("401", "403", "api key", "permission")
    if any(token in msg for token in non_fallback):
        return False
    return _is_transient_error(exc) or "404" in msg or "not_found" in msg or isinstance(
        exc, (asyncio.TimeoutError, TimeoutError)
    )


FALLBACK_GEMINI_MODEL = "gemini-3.5-flash-lite"


def _extract_usage(response) -> Optional[TokenUsage]:
    meta = getattr(response, "usage_metadata", None)
    if meta is None:
        return None
    return TokenUsage(
        prompt_tokens=getattr(meta, "prompt_token_count", None),
        output_tokens=getattr(meta, "candidates_token_count", None),
        total_tokens=getattr(meta, "total_token_count", None),
    )


def _build_user_parts(
    prompt_text: str, images: Optional[list[tuple[bytes, str]]] = None
) -> list[types.Part]:
    """Build text + optional multimodal image parts for Gemini vision."""
    parts = [types.Part.from_text(text=prompt_text)]
    if images:
        for img_bytes, mime_type in images:
            parts.append(types.Part.from_bytes(data=img_bytes, mime_type=mime_type))
    return parts


class GeminiLLMProvider:
    """LLM adapter backed by Google Gemini API (`google-genai`)."""

    name = "gemini"

    def __init__(
        self,
        api_key: str,
        model: str = "gemini-3.5-flash-lite",
        max_output_tokens: int = 1024,
        max_retries: int = 1,
        timeout_seconds: float = 25.0,
    ) -> None:
        if not api_key:
            raise ValueError("GEMINI_API_KEY is required when LLM_PROVIDER=gemini.")
        self._client = genai.Client(api_key=api_key)
        self._model = model
        self._max_output_tokens = max_output_tokens
        self._max_retries = max_retries
        self._timeout_seconds = timeout_seconds

    async def _call_gemini(
        self, contents: list[types.Content], config: types.GenerateContentConfig
    ):
        last_exc: Optional[Exception] = None
        for attempt in range(self._max_retries + 1):
            try:
                return await self._client.aio.models.generate_content(
                    model=self._model,
                    contents=contents,
                    config=config,
                )
            except Exception as exc:
                last_exc = exc
                if (
                    getattr(config, "thinking_config", None) is not None
                    and "invalid argument" in str(exc).lower()
                ):
                    config.thinking_config = None
                    continue
                if attempt < self._max_retries and _is_transient_error(exc):
                    await asyncio.sleep(0.35 * (attempt + 1))
                    continue
                break

        if (
            last_exc is not None
            and self._model != FALLBACK_GEMINI_MODEL
            and _is_fallback_eligible(last_exc)
        ):
            logger.warning(
                "Gemini model '%s' failed (%s); falling back to '%s'",
                self._model,
                type(last_exc).__name__,
                FALLBACK_GEMINI_MODEL,
            )
            try:
                return await self._client.aio.models.generate_content(
                    model=FALLBACK_GEMINI_MODEL,
                    contents=contents,
                    config=config,
                )
            except Exception as fb_exc:
                raise ProviderError(f"Gemini API error: {type(fb_exc).__name__}") from fb_exc

        raise ProviderError(
            f"Gemini API error: {type(last_exc).__name__ if last_exc else 'UnknownError'}"
        ) from last_exc

    def _token_budget_for_mode(self, answer_mode: str) -> int:
        if answer_mode in ("detailed", "step_by_step"):
            return max(self._max_output_tokens, 1400)
        return self._max_output_tokens

    def _build_thinking_config(
        self, answer_mode: str, route_intent: str
    ) -> Optional[types.ThinkingConfig]:
        if not (hasattr(types, "ThinkingConfig") and hasattr(types, "ThinkingLevel")):
            return None
        try:
            level = (
                types.ThinkingLevel.MINIMAL
                if answer_mode in ("quick", "beginner") or route_intent == "direct"
                else types.ThinkingLevel.LOW
            )
            return types.ThinkingConfig(thinking_level=level)
        except Exception:
            return None

    @staticmethod
    def _disabled_afc() -> Optional[types.AutomaticFunctionCallingConfig]:
        if hasattr(types, "AutomaticFunctionCallingConfig"):
            try:
                return types.AutomaticFunctionCallingConfig(disable=True)
            except Exception:
                return None
        return None

    async def generate_reply(
        self,
        user_message: str,
        history: list[dict[str, str]],
        preferred_language: str = "auto",
        detected_input_language: Optional[str] = None,
        search_provider: Optional[SearchProvider] = None,
        is_language_switch_only: bool = False,
        answer_mode: str = "quick",
        research_mode: bool = False,
        memory_context: Optional[list[str]] = None,
        route_intent: str = "knowledge",
        prefetched_search: Optional[
            tuple[str, list[SearchSource], dict[str, Any], SearchStatus]
        ] = None,
        images: Optional[list[tuple[bytes, str]]] = None,
        visual_generation_caption: Optional[str] = None,
    ) -> LLMGenerationResult:
        use_upfront_search = (
            search_provider is not None
            and (research_mode or route_intent == "current_research" or prefetched_search is not None)
        )
        system_prompt = build_system_prompt(
            preferred_language=preferred_language,
            has_search_tool=search_provider is not None and (use_upfront_search or route_intent not in ("direct", "knowledge")),
            detected_input_language=detected_input_language,
            is_language_switch_only=is_language_switch_only,
            answer_mode=answer_mode,
            research_mode=research_mode,
            memory_context=memory_context,
            visual_generation_caption=visual_generation_caption,
        )

        contents: list[types.Content] = []
        for msg in history:
            role = "model" if msg["role"] == "assistant" else "user"
            contents.append(
                types.Content(role=role, parts=[types.Part.from_text(text=msg["content"])])
            )

        sources: list[SearchSource] = []
        used_web_search = False
        search_status: SearchStatus = "not_needed"
        search_query: Optional[str] = None
        token_budget = self._token_budget_for_mode(answer_mode)
        thinking_cfg = self._build_thinking_config(answer_mode, route_intent)

        if use_upfront_search and search_provider is not None:
            if prefetched_search is not None:
                search_query, sources, tool_payload, search_status = prefetched_search
            else:
                search_query = " ".join(user_message.strip().split())[:220]
                sources, tool_payload, search_status = await execute_web_search_tool(
                    search_provider, search_query, max_results=5
                )
            used_web_search = True
            grounded_prompt = (
                f"{user_message}\n\n"
                "Retrieved live web search results (cite ONLY these verified URLs/titles/dates; if a date is missing, do not invent one):\n"
                f"{json.dumps(tool_payload, ensure_ascii=False)}"
            )
            contents.append(
                types.Content(role="user", parts=_build_user_parts(grounded_prompt, images))
            )
            config = types.GenerateContentConfig(
                system_instruction=system_prompt,
                temperature=0.3,
                max_output_tokens=token_budget,
                thinking_config=thinking_cfg,
                automatic_function_calling=self._disabled_afc(),
            )
            response = await self._call_gemini(contents, config)
        else:
            attach_tool = search_provider is not None and route_intent not in ("direct", "knowledge")
            contents.append(
                types.Content(role="user", parts=_build_user_parts(user_message, images))
            )
            config = types.GenerateContentConfig(
                system_instruction=system_prompt,
                temperature=0.4,
                max_output_tokens=token_budget,
                thinking_config=thinking_cfg,
                tools=[WEB_SEARCH_TOOL] if attach_tool else None,
                automatic_function_calling=None if attach_tool else self._disabled_afc(),
            )

            response = await self._call_gemini(contents, config)

            function_calls = getattr(response, "function_calls", None) or []
            if function_calls and search_provider is not None:
                call = function_calls[0]
                if call.name == "web_search":
                    args = dict(call.args or {})
                    search_query = str(args.get("query") or user_message).strip()
                    used_web_search = True
                    sources, tool_payload, search_status = await execute_web_search_tool(
                        search_provider, search_query, max_results=5
                    )

                    model_content = response.candidates[0].content
                    contents.append(model_content)
                    contents.append(
                        types.Content(
                            role="user",
                            parts=[
                                types.Part.from_function_response(
                                    name="web_search",
                                    response=tool_payload,
                                )
                            ],
                        )
                    )

                    final_config = types.GenerateContentConfig(
                        system_instruction=system_prompt,
                        temperature=0.3,
                        max_output_tokens=token_budget,
                    )
                    response = await self._call_gemini(contents, final_config)

        reply_text = (response.text or "").strip()
        if not reply_text:
            raise ProviderError("Gemini returned an empty response.")

        response_language = detect_response_language(
            reply_text,
            preferred_language=preferred_language,
            fallback_hint=detected_input_language,
        )
        has_sources = used_web_search and len(sources) > 0
        return LLMGenerationResult(
            reply_text=reply_text,
            response_language=response_language,
            knowledge_basis="web_search" if has_sources else "model_knowledge",
            used_web_search=has_sources,
            search_status=search_status,
            search_query=search_query if used_web_search else None,
            sources=sources,
            token_usage=_extract_usage(response),
        )

    async def generate_reply_stream(
        self,
        user_message: str,
        history: list[dict[str, str]],
        preferred_language: str = "auto",
        detected_input_language: Optional[str] = None,
        search_provider: Optional[SearchProvider] = None,
        is_language_switch_only: bool = False,
        answer_mode: str = "quick",
        research_mode: bool = False,
        memory_context: Optional[list[str]] = None,
        route_intent: str = "knowledge",
        prefetched_search: Optional[
            tuple[str, list[SearchSource], dict[str, Any], SearchStatus]
        ] = None,
        images: Optional[list[tuple[bytes, str]]] = None,
        visual_generation_caption: Optional[str] = None,
    ) -> AsyncIterator[dict[str, Any]]:
        """Stream response deltas and search status events via Gemini streaming API."""
        use_upfront_search = (
            search_provider is not None
            and (research_mode or route_intent == "current_research" or prefetched_search is not None)
        )
        attach_tool = search_provider is not None and (use_upfront_search or route_intent not in ("direct", "knowledge"))
        system_prompt = build_system_prompt(
            preferred_language=preferred_language,
            has_search_tool=attach_tool,
            detected_input_language=detected_input_language,
            is_language_switch_only=is_language_switch_only,
            answer_mode=answer_mode,
            research_mode=research_mode,
            memory_context=memory_context,
            visual_generation_caption=visual_generation_caption,
        )

        contents: list[types.Content] = []
        for msg in history:
            role = "model" if msg["role"] == "assistant" else "user"
            contents.append(
                types.Content(role=role, parts=[types.Part.from_text(text=msg["content"])])
            )

        token_budget = self._token_budget_for_mode(answer_mode)
        thinking_cfg = self._build_thinking_config(answer_mode, route_intent)
        accumulated_parts: list[str] = []
        detected_call = None
        last_chunk = None
        model_parts: list[Any] = []
        sources: list[SearchSource] = []
        used_web_search = False
        search_status: SearchStatus = "not_needed"
        search_query: Optional[str] = None
        search_ms = 0.0

        if use_upfront_search and search_provider is not None:
            if prefetched_search is not None:
                search_query, sources, tool_payload, search_status = prefetched_search
            else:
                search_query = " ".join(user_message.strip().split())[:220]
                yield {"type": "status", "stage": "searching", "query": search_query}
                t_s = time.perf_counter()
                sources, tool_payload, search_status = await execute_web_search_tool(
                    search_provider, search_query, max_results=5
                )
                search_ms = (time.perf_counter() - t_s) * 1000.0
            used_web_search = True
            grounded_prompt = (
                f"{user_message}\n\n"
                "Retrieved live web search results (cite ONLY these verified URLs/titles/dates; if a date is missing, do not invent one):\n"
                f"{json.dumps(tool_payload, ensure_ascii=False)}"
            )
            contents.append(
                types.Content(role="user", parts=_build_user_parts(grounded_prompt, images))
            )
            config = types.GenerateContentConfig(
                system_instruction=system_prompt,
                temperature=0.3,
                max_output_tokens=token_budget,
                thinking_config=thinking_cfg,
                automatic_function_calling=self._disabled_afc(),
            )
        else:
            contents.append(
                types.Content(role="user", parts=_build_user_parts(user_message, images))
            )
            config = types.GenerateContentConfig(
                system_instruction=system_prompt,
                temperature=0.4,
                max_output_tokens=token_budget,
                thinking_config=thinking_cfg,
                tools=[WEB_SEARCH_TOOL] if attach_tool else None,
                automatic_function_calling=None if attach_tool else self._disabled_afc(),
            )

        t_llm_start = time.perf_counter()
        llm_ttft_ms = 0.0

        async def _consume_stream(active_config: types.GenerateContentConfig) -> None:
            nonlocal detected_call, last_chunk, model_parts, llm_ttft_ms
            stream = await asyncio.wait_for(
                self._client.aio.models.generate_content_stream(
                    model=self._model,
                    contents=contents,
                    config=active_config,
                ),
                timeout=self._timeout_seconds,
            )
            async for chunk in stream:
                last_chunk = chunk
                fcs = getattr(chunk, "function_calls", None) or []
                if fcs and detected_call is None and not used_web_search:
                    detected_call = fcs[0]
                    cands = getattr(chunk, "candidates", None) or []
                    if cands and getattr(cands[0], "content", None):
                        model_parts = list(cands[0].content.parts or [])
                    continue
                delta = getattr(chunk, "text", None) or ""
                if delta and detected_call is None:
                    if llm_ttft_ms <= 0.0:
                        llm_ttft_ms = (time.perf_counter() - t_llm_start) * 1000.0
                    accumulated_parts.append(delta)
                    # Note: handled via generator below; store deltas synchronously via list isn't used here

        active_model = self._model

        async def _open_stream(
            active_config: types.GenerateContentConfig,
            model_name: str,
        ):
            try:
                return await asyncio.wait_for(
                    self._client.aio.models.generate_content_stream(
                        model=model_name,
                        contents=contents,
                        config=active_config,
                    ),
                    timeout=self._timeout_seconds,
                )
            except Exception as cfg_exc:
                if (
                    getattr(active_config, "thinking_config", None) is not None
                    and "invalid argument" in str(cfg_exc).lower()
                ):
                    active_config.thinking_config = None
                    return await asyncio.wait_for(
                        self._client.aio.models.generate_content_stream(
                            model=model_name,
                            contents=contents,
                            config=active_config,
                        ),
                        timeout=self._timeout_seconds,
                    )
                raise

        try:
            try:
                stream = await _open_stream(config, active_model)
                async for chunk in stream:
                    last_chunk = chunk
                    fcs = getattr(chunk, "function_calls", None) or []
                    if fcs and detected_call is None and not used_web_search:
                        detected_call = fcs[0]
                        cands = getattr(chunk, "candidates", None) or []
                        if cands and getattr(cands[0], "content", None):
                            model_parts = list(cands[0].content.parts or [])
                        continue
                    delta = getattr(chunk, "text", None) or ""
                    if delta and detected_call is None:
                        if llm_ttft_ms <= 0.0:
                            llm_ttft_ms = (time.perf_counter() - t_llm_start) * 1000.0
                        accumulated_parts.append(delta)
                        yield {"type": "delta", "text": delta}
            except Exception as first_exc:
                if (
                    not accumulated_parts
                    and detected_call is None
                    and active_model != FALLBACK_GEMINI_MODEL
                    and _is_fallback_eligible(first_exc)
                ):
                    logger.warning(
                        "Gemini stream model '%s' failed (%s); falling back to '%s'",
                        active_model,
                        type(first_exc).__name__,
                        FALLBACK_GEMINI_MODEL,
                    )
                    active_model = FALLBACK_GEMINI_MODEL
                    stream = await _open_stream(config, active_model)
                    async for chunk in stream:
                        last_chunk = chunk
                        fcs = getattr(chunk, "function_calls", None) or []
                        if fcs and detected_call is None and not used_web_search:
                            detected_call = fcs[0]
                            cands = getattr(chunk, "candidates", None) or []
                            if cands and getattr(cands[0], "content", None):
                                model_parts = list(cands[0].content.parts or [])
                            continue
                        delta = getattr(chunk, "text", None) or ""
                        if delta and detected_call is None:
                            if llm_ttft_ms <= 0.0:
                                llm_ttft_ms = (time.perf_counter() - t_llm_start) * 1000.0
                            accumulated_parts.append(delta)
                            yield {"type": "delta", "text": delta}
                else:
                    raise
        except (asyncio.TimeoutError, TimeoutError) as exc:
            raise ProviderTimeoutError("Gemini stream timed out.") from exc
        except Exception as exc:
            raise ProviderError(f"Gemini stream error: {type(exc).__name__}") from exc

        del _consume_stream  # clean local symbol

        if detected_call is not None and detected_call.name == "web_search" and search_provider is not None:
            args = dict(detected_call.args or {})
            search_query = str(args.get("query") or user_message).strip()
            used_web_search = True
            yield {"type": "status", "stage": "searching", "query": search_query}

            t_s2 = time.perf_counter()
            sources, tool_payload, search_status = await execute_web_search_tool(
                search_provider, search_query, max_results=5
            )
            search_ms += (time.perf_counter() - t_s2) * 1000.0

            contents.append(
                types.Content(
                    role="model",
                    parts=model_parts
                    or [
                        types.Part.from_function_call(
                            name="web_search", args={"query": search_query}
                        )
                    ],
                )
            )
            contents.append(
                types.Content(
                    role="user",
                    parts=[
                        types.Part.from_function_response(
                            name="web_search",
                            response=tool_payload,
                        )
                    ],
                )
            )

            final_config = types.GenerateContentConfig(
                system_instruction=system_prompt,
                temperature=0.3,
                max_output_tokens=token_budget,
                thinking_config=thinking_cfg,
            )
            try:
                final_stream = await _open_stream(final_config, active_model)
                async for chunk in final_stream:
                    last_chunk = chunk
                    delta = getattr(chunk, "text", None) or ""
                    if delta:
                        if llm_ttft_ms <= 0.0:
                            llm_ttft_ms = (time.perf_counter() - t_llm_start) * 1000.0
                        accumulated_parts.append(delta)
                        yield {"type": "delta", "text": delta}
            except (asyncio.TimeoutError, TimeoutError) as exc:
                raise ProviderTimeoutError("Gemini stream timed out.") from exc
            except Exception as exc:
                raise ProviderError(f"Gemini stream error: {type(exc).__name__}") from exc

        llm_total_ms = (time.perf_counter() - t_llm_start) * 1000.0
        reply_text = "".join(accumulated_parts).strip()
        if not reply_text:
            raise ProviderError("Gemini returned an empty response.")

        response_language = detect_response_language(
            reply_text,
            preferred_language=preferred_language,
            fallback_hint=detected_input_language,
        )
        has_sources = used_web_search and len(sources) > 0
        yield {
            "type": "result",
            "search_ms": round(search_ms, 1),
            "llm_ttft_ms": round(llm_ttft_ms, 1),
            "llm_total_ms": round(llm_total_ms, 1),
            "result": LLMGenerationResult(
                reply_text=reply_text,
                response_language=response_language,
                knowledge_basis="web_search" if has_sources else "model_knowledge",
                used_web_search=has_sources,
                search_status=search_status,
                search_query=search_query if used_web_search else None,
                sources=sources,
                token_usage=_extract_usage(last_chunk),
            ),
        }
