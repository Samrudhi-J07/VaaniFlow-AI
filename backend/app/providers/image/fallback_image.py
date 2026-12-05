"""Resilient auto-fallback image generation provider (primary Gemini + free-tier Flux fallback)."""

import logging
import time

from app.providers.base import (
    GeneratedImageBytes,
    ImageGenerationProvider,
    ProviderQuotaError,
)

logger = logging.getLogger(__name__)


class FallbackImageProvider:
    """Tries primary provider first; falls back seamlessly if primary quota is exhausted."""

    def __init__(
        self,
        primary: ImageGenerationProvider,
        fallback: ImageGenerationProvider,
        quota_cooldown_seconds: float = 300.0,
    ) -> None:
        self._primary = primary
        self._fallback = fallback
        self._quota_cooldown = quota_cooldown_seconds
        self._primary_blocked_until = 0.0
        self.name = primary.name

    async def generate_images(
        self,
        prompt: str,
        count: int = 1,
        aspect_ratio: str = "16:9",
    ) -> list[GeneratedImageBytes]:
        now = time.monotonic()
        if now >= self._primary_blocked_until:
            try:
                res = await self._primary.generate_images(
                    prompt=prompt,
                    count=count,
                    aspect_ratio=aspect_ratio,
                )
                self.name = self._primary.name
                return res
            except ProviderQuotaError as exc:
                self._primary_blocked_until = now + self._quota_cooldown
                logger.info(
                    "Primary image provider (%s) quota unavailable (%s); falling back to %s for %.0fs.",
                    self._primary.name,
                    exc,
                    self._fallback.name,
                    self._quota_cooldown,
                )

        res = await self._fallback.generate_images(
            prompt=prompt,
            count=count,
            aspect_ratio=aspect_ratio,
        )
        self.name = self._fallback.name
        return res
