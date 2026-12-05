"""Live verification script for EdgeTTS across English, Hindi, Marathi, and long responses."""

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.providers.tts.edge_tts_provider import EdgeTTSProvider


async def main() -> int:
    provider = EdgeTTSProvider()
    cases = [
        ("en", "Hello! VaaniFlow supports natural English voice responses."),
        ("hi", "नमस्ते! वानीफ़्लो हिंदी में आपके सवालों का साफ़ और सहज जवाब देता है।"),
        ("mr", "नमस्कार! वाणीफ्लो मराठीत तुमच्या प्रश्नांची नैसर्गिक आवाजात उत्तरे देते."),
        (
            "en",
            (
                "Artificial intelligence helps computers recognize patterns and assist people. "
                * 14
            ),
        ),
    ]

    for idx, (lang, text) in enumerate(cases, 1):
        res = await provider.synthesize(text=text, language=lang)
        if res is None or len(res.audio_bytes) < 1000:
            print(f"[{idx}] FAILED lang={lang}")
            return 1
        print(
            f"[{idx}] OK lang={lang} voice={res.voice_used} "
            f"chars={len(text)} audio_bytes={len(res.audio_bytes)}"
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
