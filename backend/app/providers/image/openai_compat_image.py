"""OpenAI-compatible /images/generations adapter (DALL-E 3, gpt-image-1, etc.)."""

import base64
from typing import Optional
import httpx

from app.providers.base import GeneratedImageBytes, ProviderError, ProviderTimeoutError


class OpenAICompatImageProvider:
    """OpenAI-compatible image generation adapter."""

    name = "openai_compat"

    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str = "dall-e-3",
        timeout_seconds: float = 35.0,
    ) -> None:
        if not api_key:
            raise ValueError("OPENAI_COMPAT_API_KEY is required when IMAGE_PROVIDER=openai_compat.")
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._model = model
        self._timeout_seconds = timeout_seconds

    @staticmethod
    def _size_for_aspect(aspect_ratio: str) -> str:
        mapping = {
            "1:1": "1024x1024",
            "16:9": "1792x1024",
            "9:16": "1024x1792",
            "4:3": "1024x1024",
            "3:4": "1024x1024",
        }
        return mapping.get(aspect_ratio, "1024x1024")

    async def generate_images(
        self,
        prompt: str,
        count: int = 1,
        aspect_ratio: str = "16:9",
    ) -> list[GeneratedImageBytes]:
        safe_count = max(1, min(3, count))
        if "dall-e-3" in self._model.lower():
            safe_count = 1  # DALL-E 3 accepts n=1 per call

        payload = {
            "model": self._model,
            "prompt": prompt,
            "n": safe_count,
            "size": self._size_for_aspect(aspect_ratio),
            "response_format": "b64_json",
        }
        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }

        try:
            async with httpx.AsyncClient(timeout=self._timeout_seconds) as client:
                resp = await client.post(
                    f"{self._base_url}/images/generations",
                    headers=headers,
                    json=payload,
                )
                if resp.status_code == 429:
                    raise ProviderError("Image generation rate limit reached.")
                resp.raise_for_status()
                body = resp.json()
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError("OpenAI image generation timed out.") from exc
        except ProviderError:
            raise
        except Exception as exc:
            raise ProviderError(f"OpenAI image error: {type(exc).__name__}") from exc

        results: list[GeneratedImageBytes] = []
        for entry in body.get("data", []):
            b64 = entry.get("b64_json")
            revised = entry.get("revised_prompt")
            if b64:
                results.append(
                    GeneratedImageBytes(
                        data=base64.b64decode(b64),
                        mime_type="image/png",
                        revised_prompt=revised or prompt,
                    )
                )
        if not results:
            raise ProviderError("Image provider returned no generated image data.")
        return results
