"""Gemini multimodal audio STT adapter (single-key alternative)."""

import json
import re
from google import genai
from google.genai import types

from app.providers.base import TranscriptionResult
from app.services.prompts import normalize_language_code


class GeminiSTTProvider:
    """Speech-to-text adapter powered by Gemini multimodal audio understanding."""

    name = "gemini"

    def __init__(self, api_key: str, model: str = "gemini-3.5-flash") -> None:
        if not api_key:
            raise ValueError("GEMINI_API_KEY is required when STT_PROVIDER=gemini.")
        self._client = genai.Client(api_key=api_key)
        self._model = model

    async def transcribe(
        self,
        audio_bytes: bytes,
        filename: str,
        content_type: str,
        language_hint: str = "auto",
    ) -> TranscriptionResult:
        mime = (content_type or "audio/webm").split(";")[0].strip()
        hint_note = (
            f"Preferred language hint: {language_hint}."
            if language_hint in ("en", "hi", "mr")
            else "Speech may be English, Hindi, Marathi, or mixed Hinglish/Minglish."
        )
        prompt = (
            "Transcribe this user voice clip accurately. "
            f"{hint_note} "
            "Return ONLY valid JSON with keys: "
            '{"text": string, "detected_language": "en"|"hi"|"mr"|"mixed", '
            '"is_clear": boolean, "confidence": number}. '
            "Set is_clear=false and text='' if the audio is silent, noise-only, or unintelligible."
        )
        response = await self._client.aio.models.generate_content(
            model=self._model,
            contents=[
                types.Part.from_bytes(data=audio_bytes, mime_type=mime),
                prompt,
            ],
            config=types.GenerateContentConfig(temperature=0.0),
        )
        raw = (response.text or "").strip()
        raw = re.sub(r"^```json\s*|\s*```$", "", raw, flags=re.IGNORECASE).strip()
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            return TranscriptionResult(
                text=raw,
                detected_language=normalize_language_code(language_hint),
                confidence=0.8 if raw else 0.0,
                is_clear=bool(raw),
                reason=None if raw else "empty_transcript",
            )

        text = str(parsed.get("text", "")).strip()
        is_clear = bool(parsed.get("is_clear", bool(text))) and len(text) >= 2
        detected = normalize_language_code(str(parsed.get("detected_language", "auto")))
        conf = float(parsed.get("confidence", 0.9 if is_clear else 0.2))
        return TranscriptionResult(
            text=text,
            detected_language=detected,
            confidence=max(0.0, min(1.0, conf)),
            is_clear=is_clear,
            reason=None if is_clear else "low_speech_clarity",
        )
