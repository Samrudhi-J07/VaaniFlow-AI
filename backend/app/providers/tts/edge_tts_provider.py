"""Edge Neural TTS adapter with verified EN/HI/MR voices, fallback chain, and concurrent chunked synthesis."""

import asyncio
import logging
from typing import Optional
import edge_tts

from app.providers.base import TTSResult
from app.services.prompts import chunk_text_for_tts, normalize_language_code

logger = logging.getLogger(__name__)

# Ordered for lowest latency while preserving crisp EN/HI/MR neural speech quality
VOICE_CANDIDATES: dict[str, list[str]] = {
    "en": ["en-IN-NeerjaNeural", "en-IN-PrabhatNeural", "en-IN-NeerjaExpressiveNeural"],
    "hi": ["hi-IN-SwaraNeural", "hi-IN-MadhurNeural"],
    "mr": ["mr-IN-AarohiNeural", "mr-IN-ManoharNeural"],
}


class EdgeTTSProvider:
    """Free neural TTS adapter supporting English (en-IN), Hindi (hi-IN), and Marathi (mr-IN)."""

    name = "edge"

    def __init__(self, rate: str = "+0%") -> None:
        self._rate = rate

    async def _synthesize_chunk(self, text: str, voice: str) -> bytes:
        communicate = edge_tts.Communicate(text=text, voice=voice, rate=self._rate)
        parts: list[bytes] = []
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio" and chunk.get("data"):
                parts.append(chunk["data"])
        return b"".join(parts)

    async def synthesize(self, text: str, language: str = "en") -> Optional[TTSResult]:
        chunks = chunk_text_for_tts(text)
        if not chunks:
            return None

        lang_code = normalize_language_code(language)
        candidates = VOICE_CANDIDATES.get(lang_code)
        if not candidates:
            # Unsupported language code -> fallback cleanly to English candidates
            candidates = VOICE_CANDIDATES["en"]

        for voice in candidates:
            try:
                if len(chunks) == 1:
                    audio_bytes = await self._synthesize_chunk(chunks[0], voice)
                    if not audio_bytes:
                        raise RuntimeError(f"Empty audio returned for voice {voice}")
                    combined = audio_bytes
                else:
                    audio_parts = list(
                        await asyncio.gather(
                            *(self._synthesize_chunk(chunk_text, voice) for chunk_text in chunks)
                        )
                    )
                    if any(not part for part in audio_parts):
                        raise RuntimeError(f"Empty audio chunk returned for voice {voice}")
                    combined = b"".join(audio_parts)

                if combined:
                    return TTSResult(
                        audio_bytes=combined,
                        mime_type="audio/mpeg",
                        voice_used=voice,
                    )
            except Exception as exc:
                logger.warning("EdgeTTS voice=%s unavailable/failed: %s", voice, exc)
                continue

        return None
