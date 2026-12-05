"""Free-tier friendly Pollinations AI image generation adapter with clear error handling."""

import asyncio
import json
import logging
import random
import urllib.parse
import httpx

from app.providers.base import GeneratedImageBytes, ProviderError, ProviderTimeoutError

logger = logging.getLogger(__name__)


def _aspect_to_dimensions(aspect_ratio: str) -> tuple[int, int]:
    mapping = {
        "1:1": (1024, 1024),
        "16:9": (1024, 576),
        "4:3": (1024, 768),
        "3:4": (768, 1024),
        "9:16": (576, 1024),
    }
    return mapping.get(aspect_ratio, (1024, 576))


def _sniff_image_mime(data: bytes) -> str:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return ""


def _extract_error_message(resp: httpx.Response) -> str:
    try:
        body = resp.json()
        err = body.get("error")
        if isinstance(err, dict) and err.get("message"):
            return str(err["message"])
        if isinstance(err, str) and err:
            return err
        if body.get("message"):
            return str(body["message"])
    except (json.JSONDecodeError, ValueError, TypeError):
        pass
    return f"Image service error (HTTP {resp.status_code})."


class PollinationsImageProvider:
    """Generates images via Pollinations AI endpoint with clear quota/rate-limit diagnostics."""

    name = "pollinations"

    def __init__(
        self,
        model: str = "",
        api_key: str = "",
        timeout_seconds: float = 35.0,
        max_retries: int = 1,
    ) -> None:
        self._model = model.strip()
        self._api_key = api_key.strip()
        self._timeout_seconds = timeout_seconds
        self._max_retries = max_retries

    async def _fetch_single(
        self,
        client: httpx.AsyncClient,
        prompt: str,
        width: int,
        height: int,
        seed: int,
    ) -> GeneratedImageBytes:
        encoded = urllib.parse.quote(prompt[:600], safe="")
        model_param = (
            f"&model={urllib.parse.quote(self._model)}" if self._model else ""
        )
        url = (
            f"https://image.pollinations.ai/prompt/{encoded}"
            f"?width={width}&height={height}{model_param}"
            f"&seed={seed}&nologo=true"
        )

        last_err: Exception | None = None
        for attempt in range(self._max_retries + 1):
            try:
                resp = await client.get(url, follow_redirects=True)
                if resp.status_code in (402, 429):
                    msg = _extract_error_message(resp)
                    raise ProviderError(msg)
                if resp.status_code in (502, 503, 504):
                    if attempt < self._max_retries:
                        await asyncio.sleep(2.5)
                        continue
                    raise ProviderError(_extract_error_message(resp))
                resp.raise_for_status()
                data = resp.content
                mime = _sniff_image_mime(data)
                if not mime or len(data) < 256:
                    raise ProviderError("Image service returned invalid image data.")
                return GeneratedImageBytes(
                    data=data,
                    mime_type=mime,
                    revised_prompt=prompt,
                )
            except httpx.TimeoutException as exc:
                last_err = exc
                if attempt < self._max_retries:
                    await asyncio.sleep(1.0)
                    continue
                raise ProviderTimeoutError("Image generation timed out.") from exc
            except ProviderError:
                raise
            except Exception as exc:
                last_err = exc
                if attempt < self._max_retries:
                    await asyncio.sleep(1.0)
                    continue
                raise ProviderError(f"Image generation error: {type(exc).__name__}") from exc

        raise ProviderError(f"Image generation failed: {last_err}")

    async def generate_images(
        self,
        prompt: str,
        count: int = 1,
        aspect_ratio: str = "16:9",
    ) -> list[GeneratedImageBytes]:
        safe_count = max(1, min(3, count))
        width, height = _aspect_to_dimensions(aspect_ratio)
        base_seed = random.randint(1000, 9_999_999)

        headers = {"User-Agent": "VaaniFlowAI/1.0"}
        if self._api_key:
            headers["Authorization"] = f"Bearer {self._api_key}"

        results: list[GeneratedImageBytes] = []
        async with httpx.AsyncClient(
            timeout=self._timeout_seconds,
            headers=headers,
        ) as client:
            for idx in range(safe_count):
                if idx > 0:
                    await asyncio.sleep(1.0)
                item = await self._fetch_single(
                    client, prompt, width, height, base_seed + idx * 137
                )
                results.append(item)
        return results
