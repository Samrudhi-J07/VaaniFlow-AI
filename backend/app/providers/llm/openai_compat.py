"""OpenAI-compatible LLM adapter (Groq Llama, OpenRouter, OpenAI, Ollama)."""

import base64
import json
import logging
from typing import Any, Optional
import httpx

from app.models.schemas import SearchSource, SearchStatus
from app.providers.base import (
    LLMGenerationResult,
    ProviderError,
    SearchProvider,
    TokenUsage,
)
from app.providers.search.utils import execute_web_search_tool
from app.services.prompts import build_system_prompt, detect_response_language

logger = logging.getLogger(__name__)

OPENAI_SEARCH_TOOL = [
    {
        "type": "function",
        "function": {
            "name": "web_search",
            "description": (
                "Search the live web for current, recent, time-sensitive, or verifiable facts."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Web search query."}
                },
                "required": ["query"],
            },
        },
    }
]


class OpenAICompatLLMProvider:
    """Replaceable OpenAI-compatible chat completions adapter."""

    name = "openai_compat"

    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        max_output_tokens: int = 1024,
    ) -> None:
        if not api_key:
            raise ValueError("OPENAI_COMPAT_API_KEY is required when LLM_PROVIDER=openai_compat.")
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._model = model
        self._max_output_tokens = max_output_tokens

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
        images: Optional[list[tuple[bytes, str]]] = None,
        visual_generation_caption: Optional[str] = None,
    ) -> LLMGenerationResult:
        system_prompt = build_system_prompt(
            preferred_language=preferred_language,
            has_search_tool=search_provider is not None,
            detected_input_language=detected_input_language,
            is_language_switch_only=is_language_switch_only,
            answer_mode=answer_mode,
            research_mode=research_mode,
            memory_context=memory_context,
            visual_generation_caption=visual_generation_caption,
        )

        messages: list[dict] = [{"role": "system", "content": system_prompt}]
        messages.extend(history)

        sources: list[SearchSource] = []
        used_web_search = False
        search_status: SearchStatus = "not_needed"
        search_query: Optional[str] = None

        def _user_content(prompt_text: str):
            if not images:
                return prompt_text
            parts: list[dict[str, Any]] = [{"type": "text", "text": prompt_text}]
            for img_bytes, mime_type in images:
                b64 = base64.b64encode(img_bytes).decode("ascii")
                parts.append(
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:{mime_type};base64,{b64}"},
                    }
                )
            return parts

        if research_mode and search_provider is not None:
            search_query = " ".join(user_message.strip().split())[:220]
            used_web_search = True
            sources, tool_payload, search_status = await execute_web_search_tool(
                search_provider, search_query, max_results=5
            )
            prompt_with_search = (
                f"{user_message}\n\n"
                "Retrieved live web search results (cite ONLY these verified URLs/titles/dates; if a date is missing, do not invent one):\n"
                f"{json.dumps(tool_payload, ensure_ascii=False)}"
            )
            messages.append({"role": "user", "content": _user_content(prompt_with_search)})
        else:
            messages.append({"role": "user", "content": _user_content(user_message)})

        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }

        token_budget = (
            max(self._max_output_tokens, 1400)
            if answer_mode in ("detailed", "step_by_step")
            else self._max_output_tokens
        )

        payload: dict = {
            "model": self._model,
            "messages": messages,
            "temperature": 0.3 if research_mode else 0.4,
            "max_tokens": token_budget,
        }
        if search_provider is not None and not used_web_search:
            payload["tools"] = OPENAI_SEARCH_TOOL
            payload["tool_choice"] = "auto"

        async with httpx.AsyncClient(timeout=40.0) as client:
            resp = await client.post(
                f"{self._base_url}/chat/completions", headers=headers, json=payload
            )
            resp.raise_for_status()
            data = resp.json()

            choice_msg = data["choices"][0]["message"]
            tool_calls = choice_msg.get("tool_calls") or []

            if tool_calls and search_provider is not None:
                call = tool_calls[0]
                fn = call.get("function", {})
                if fn.get("name") == "web_search":
                    try:
                        args = json.loads(fn.get("arguments") or "{}")
                    except json.JSONDecodeError:
                        args = {}
                    search_query = str(args.get("query") or user_message).strip()
                    used_web_search = True
                    sources, tool_payload, search_status = await execute_web_search_tool(
                        search_provider, search_query, max_results=5
                    )
                    tool_result = json.dumps(tool_payload, ensure_ascii=False)

                    messages.append(choice_msg)
                    messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": call["id"],
                            "content": tool_result,
                        }
                    )
                    second_payload = {
                        "model": self._model,
                        "messages": messages,
                        "temperature": 0.3,
                    }
                    second_resp = await client.post(
                        f"{self._base_url}/chat/completions",
                        headers=headers,
                        json=second_payload,
                    )
                    second_resp.raise_for_status()
                    choice_msg = second_resp.json()["choices"][0]["message"]

        reply_text = (choice_msg.get("content") or "").strip()
        if not reply_text:
            raise ProviderError("LLM provider returned an empty response.")

        response_language = detect_response_language(
            reply_text,
            preferred_language=preferred_language,
            fallback_hint=detected_input_language,
        )
        usage_raw = data.get("usage") or {}
        token_usage = (
            TokenUsage(
                prompt_tokens=usage_raw.get("prompt_tokens"),
                output_tokens=usage_raw.get("completion_tokens"),
                total_tokens=usage_raw.get("total_tokens"),
            )
            if usage_raw
            else None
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
            token_usage=token_usage,
        )
