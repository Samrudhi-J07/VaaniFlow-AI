"""Google Gemini native image generation and Imagen adapter via google-genai."""

import asyncio
import logging
from typing import Optional
from google import genai
from google.genai import types

from app.providers.base import (
    GeneratedImageBytes,
    ProviderError,
    ProviderQuotaError,
    ProviderTimeoutError,
)

logger = logging.getLogger(__name__)


class GeminiImageProvider:
    """Generates images via Gemini native image models (e.g. gemini-2.5-flash-image) or Imagen."""

    name = "gemini"

    def __init__(
        self,
        api_key: str,
        model: str = "gemini-2.5-flash-image",
        timeout_seconds: float = 35.0,
    ) -> None:
        if not api_key:
            raise ValueError("GEMINI_API_KEY is required when IMAGE_PROVIDER=gemini.")
        self._client = genai.Client(api_key=api_key)
        self._model = model
        self._timeout_seconds = timeout_seconds

    async def _generate_single_native(
        self, prompt: str, aspect_ratio: str
    ) -> GeneratedImageBytes:
        cfg_kwargs: dict = {"response_modalities": ["IMAGE"]}
        if hasattr(types, "ImageConfig"):
            cfg_kwargs["image_config"] = types.ImageConfig(aspect_ratio=aspect_ratio)
        config = types.GenerateContentConfig(**cfg_kwargs)

        try:
            response = await asyncio.wait_for(
                self._client.aio.models.generate_content(
                    model=self._model,
                    contents=prompt,
                    config=config,
                ),
                timeout=self._timeout_seconds,
            )
        except (asyncio.TimeoutError, TimeoutError) as exc:
            raise ProviderTimeoutError("Gemini image generation timed out.") from exc
        except Exception as exc:
            msg = str(exc).lower()
            if "429" in msg or "rate limit" in msg or "quota" in msg or "resource_exhausted" in msg:
                raise ProviderQuotaError(
                    "Gemini image generation quota/free-tier limit reached."
                ) from exc
            if "safety" in msg or "blocked" in msg:
                raise ProviderError("Image prompt was blocked by content safety policies.") from exc
            raise ProviderError(f"Gemini image API error: {type(exc).__name__}") from exc

        candidates = getattr(response, "candidates", None) or []
        for cand in candidates:
            content = getattr(cand, "content", None)
            parts = getattr(content, "parts", None) or []
            for part in parts:
                inline = getattr(part, "inline_data", None)
                if inline and getattr(inline, "data", None):
                    mime = getattr(inline, "mime_type", None) or "image/png"
                    return GeneratedImageBytes(
                        data=bytes(inline.data),
                        mime_type=mime,
                        revised_prompt=prompt,
                    )
        raise ProviderError("Gemini did not return an image for this prompt.")

    async def generate_images(
        self,
        prompt: str,
        count: int = 1,
        aspect_ratio: str = "16:9",
    ) -> list[GeneratedImageBytes]:
        safe_count = max(1, min(3, count))
        if "imagen" in self._model.lower():
            try:
                config = types.GenerateImagesConfig(
                    number_of_images=safe_count,
                    aspect_ratio=aspect_ratio,
                    output_mime_type="image/png",
                )
                response = await asyncio.wait_for(
                    self._client.aio.models.generate_images(
                        model=self._model,
                        prompt=prompt,
                        config=config,
                    ),
                    timeout=self._timeout_seconds,
                )
            except (asyncio.TimeoutError, TimeoutError) as exc:
                raise ProviderTimeoutError("Imagen generation timed out.") from exc
            except Exception as exc:
                raise ProviderError(f"Imagen API error: {type(exc).__name__}") from exc

            items: list[GeneratedImageBytes] = []
            for gen_img in getattr(response, "generated_images", None) or []:
                img_obj = getattr(gen_img, "image", None)
                raw = getattr(img_obj, "image_bytes", None)
                if raw:
                    items.append(
                        GeneratedImageBytes(
                            data=bytes(raw),
                            mime_type="image/png",
                            revised_prompt=prompt,
                        )
                    )
            if not items:
                raise ProviderError("Imagen returned no images.")
            return items

        # Native Gemini multimodal image model (supports variations cleanly in parallel)
        if safe_count == 1:
            return [await self._generate_single_native(prompt, aspect_ratio)]

        variation_angles = [
            f"{prompt}, distinct composition variation A",
            f"{prompt}, fresh artistic lighting variation B",
            f"{prompt}, alternative perspective variation C",
        ][:safe_count]
        results = await asyncio.gather(
            *[self._generate_single_native(p, aspect_ratio) for p in variation_angles]
        )
        return list(results)
