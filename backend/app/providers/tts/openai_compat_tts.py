"""OpenAI-compatible TTS adapter (/audio/speech) for replaceable cloud voices."""

import logging
from typing import Optional
import httpx

from app.providers.base import TTSResult
from app.services.prompts import chunk_text_for_tts

logger = logging.getLogger(__name__)


class OpenAICompatTTSProvider:
    """Replaceable TTS adapter for any OpenAI-compatible /audio/speech endpoint."""

    name = "openai_compat"

    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str = "tts-1",
        voice: str = "alloy",
    ) -> None:
        if not api_key:
            raise ValueError("OPENAI_COMPAT_API_KEY is required when TTS_PROVIDER=openai_compat.")
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._model = model
        self._voice = voice

    async def synthesize(self, text: str, language: str = "en") -> Optional[TTSResult]:
        chunks = chunk_text_for_tts(text)
        if not chunks:
            return None

        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }
        try:
            parts: list[bytes] = []
            async with httpx.AsyncClient(timeout=20.0) as client:
                for chunk_text in chunks:
                    resp = await client.post(
                        f"{self._base_url}/audio/speech",
                        headers=headers,
                        json={
                            "model": self._model,
                            "voice": self._voice,
                            "input": chunk_text,
                            "response_format": "mp3",
                        },
                    )
                    resp.raise_for_status()
                    if resp.content:
                        parts.append(resp.content)
            combined = b"".join(parts)
            if not combined:
                return None
            return TTSResult(
                audio_bytes=combined,
                mime_type="audio/mpeg",
                voice_used=f"{self._model}:{self._voice}",
            )
        except Exception as exc:
            logger.warning("OpenAICompat TTS failed: %s", exc)
            return None
