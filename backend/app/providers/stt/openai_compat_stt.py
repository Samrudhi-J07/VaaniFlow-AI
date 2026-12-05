"""OpenAI-compatible STT adapter via HTTP multipart upload."""

import httpx

from app.providers.base import TranscriptionResult
from app.services.prompts import normalize_language_code


class OpenAICompatSTTProvider:
    """STT adapter for any OpenAI-compatible /audio/transcriptions endpoint."""

    name = "openai_compat"

    def __init__(self, base_url: str, api_key: str, model: str = "whisper-1") -> None:
        if not api_key:
            raise ValueError("OPENAI_COMPAT_API_KEY is required when STT_PROVIDER=openai_compat.")
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._model = model

    async def transcribe(
        self,
        audio_bytes: bytes,
        filename: str,
        content_type: str,
        language_hint: str = "auto",
    ) -> TranscriptionResult:
        data: dict[str, str] = {"model": self._model, "response_format": "verbose_json"}
        if language_hint in ("en", "hi", "mr"):
            data["language"] = language_hint

        headers = {"Authorization": f"Bearer {self._api_key}"}
        files = {
            "file": (filename or "speech.webm", audio_bytes, content_type or "audio/webm")
        }

        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                f"{self._base_url}/audio/transcriptions",
                headers=headers,
                data=data,
                files=files,
            )
            resp.raise_for_status()
            payload = resp.json()

        text = str(payload.get("text", "")).strip()
        detected = normalize_language_code(payload.get("language"))
        is_clear = len(text) >= 2
        return TranscriptionResult(
            text=text,
            detected_language=detected,
            confidence=0.9 if is_clear else 0.1,
            is_clear=is_clear,
            reason=None if is_clear else "empty_transcript",
        )
