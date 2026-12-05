"""Groq Whisper multilingual STT adapter."""

import math
from groq import AsyncGroq

from app.models.schemas import WordConfidence
from app.providers.base import TranscriptionResult
from app.services.prompts import normalize_language_code


def _extract_attr(obj: object, key: str, default: object = None):
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


class GroqWhisperSTTProvider:
    """Fast multilingual STT via Groq Whisper."""

    name = "groq"

    def __init__(self, api_key: str, model: str = "whisper-large-v3-turbo") -> None:
        if not api_key:
            raise ValueError("GROQ_API_KEY is required when STT_PROVIDER=groq.")
        self._client = AsyncGroq(api_key=api_key)
        self._model = model

    async def transcribe(
        self,
        audio_bytes: bytes,
        filename: str,
        content_type: str,
        language_hint: str = "auto",
    ) -> TranscriptionResult:
        kwargs: dict = {
            "file": (filename or "speech.webm", audio_bytes, content_type or "audio/webm"),
            "model": self._model,
            "response_format": "verbose_json",
            "timestamp_granularities": ["segment", "word"],
            "temperature": 0.0,
            "prompt": (
                "Multilingual speech in English, Hindi (हिन्दी), Marathi (मराठी), "
                "Hinglish, and Minglish."
            ),
        }
        if language_hint in ("en", "hi", "mr"):
            kwargs["language"] = language_hint

        response = await self._client.audio.transcriptions.create(**kwargs)

        text = (getattr(response, "text", "") or "").strip()
        raw_lang = getattr(response, "language", None)
        detected_lang = normalize_language_code(raw_lang)
        segments = getattr(response, "segments", None) or []
        raw_words = getattr(response, "words", None) or []

        no_speech_probs = [
            float(_extract_attr(seg, "no_speech_prob", 0.0))
            for seg in segments
        ]
        avg_logprobs = [
            float(_extract_attr(seg, "avg_logprob", -0.2))
            for seg in segments
        ]

        max_no_speech = max(no_speech_probs) if no_speech_probs else 0.0
        mean_logprob = sum(avg_logprobs) / len(avg_logprobs) if avg_logprobs else -0.2

        is_clear = True
        reason = None
        if len(text) < 2:
            is_clear = False
            reason = "empty_transcript"
        elif max_no_speech > 0.78 and mean_logprob < -1.0:
            is_clear = False
            reason = "low_speech_clarity"
        elif mean_logprob < -1.45:
            is_clear = False
            reason = "low_transcription_confidence"

        # Derive genuine confidence score from acoustic speech prob and token logprob
        prob_from_logprob = math.exp(max(-3.0, min(0.0, mean_logprob)))
        confidence = max(
            0.0,
            min(1.0, 0.55 * (1.0 - max_no_speech) + 0.45 * prob_from_logprob),
        )

        # Build per-word confidence tokens from segments & word timestamps when available
        word_confidences: list[WordConfidence] = []
        seg_ranges: list[tuple[float, float, float]] = []
        for seg in segments:
            s_start = float(_extract_attr(seg, "start", 0.0))
            s_end = float(_extract_attr(seg, "end", 0.0))
            s_no_speech = float(_extract_attr(seg, "no_speech_prob", max_no_speech))
            s_logprob = float(_extract_attr(seg, "avg_logprob", mean_logprob))
            s_prob = max(
                0.0,
                min(
                    1.0,
                    0.55 * (1.0 - s_no_speech)
                    + 0.45 * math.exp(max(-3.0, min(0.0, s_logprob))),
                ),
            )
            seg_ranges.append((s_start, s_end, s_prob))

        if raw_words:
            for w in raw_words:
                w_text = str(_extract_attr(w, "word", "")).strip()
                if not w_text:
                    continue
                w_start = _extract_attr(w, "start", None)
                w_end = _extract_attr(w, "end", None)
                w_conf = _extract_attr(w, "probability", None)
                if w_conf is None and w_start is not None and seg_ranges:
                    mid = float(w_start)
                    matched = [c for s, e, c in seg_ranges if s <= mid <= e + 0.1]
                    w_conf = matched[0] if matched else confidence
                val = float(w_conf) if w_conf is not None else confidence
                word_confidences.append(
                    WordConfidence(
                        word=w_text,
                        confidence=round(max(0.0, min(1.0, val)), 3),
                        start=float(w_start) if w_start is not None else None,
                        end=float(w_end) if w_end is not None else None,
                    )
                )
        elif segments:
            for seg in segments:
                seg_text = str(_extract_attr(seg, "text", "")).strip()
                if not seg_text:
                    continue
                s_start = float(_extract_attr(seg, "start", 0.0))
                s_end = float(_extract_attr(seg, "end", 0.0))
                s_no_speech = float(_extract_attr(seg, "no_speech_prob", max_no_speech))
                s_logprob = float(_extract_attr(seg, "avg_logprob", mean_logprob))
                s_conf = round(
                    max(
                        0.0,
                        min(
                            1.0,
                            0.55 * (1.0 - s_no_speech)
                            + 0.45 * math.exp(max(-3.0, min(0.0, s_logprob))),
                        ),
                    ),
                    3,
                )
                for token in seg_text.split():
                    word_confidences.append(
                        WordConfidence(
                            word=token,
                            confidence=s_conf,
                            start=s_start,
                            end=s_end,
                        )
                    )
        elif text:
            rounded = round(confidence, 3)
            for token in text.split():
                word_confidences.append(WordConfidence(word=token, confidence=rounded))

        return TranscriptionResult(
            text=text,
            detected_language=detected_lang,
            confidence=round(confidence, 3),
            is_clear=is_clear,
            reason=reason,
            word_confidences=word_confidences,
        )
