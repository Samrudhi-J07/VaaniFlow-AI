"""Live full-stack E2E check against the running Vite + FastAPI + SQLite + Groq + Gemini + Tavily + EdgeTTS stack."""

import asyncio
import json
import sys
from pathlib import Path
import httpx

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.providers.tts.edge_tts_provider import EdgeTTSProvider


async def main() -> int:
    async with httpx.AsyncClient(timeout=45.0) as client:
        health = (await client.get("http://127.0.0.1:5173/api/health")).json()
        print("LIVE HEALTH:", json.dumps(health))

        # 1. Generate real Marathi speech audio -> Groq Whisper STT (/api/voice/transcribe)
        tts = EdgeTTSProvider()
        clip = await tts.synthesize(
            "कृत्रिम बुद्धिमत्ता म्हणजे काय ते थोडक्यात सांगा.", language="mr"
        )
        assert clip is not None and len(clip.audio_bytes) > 1000

        tr = await client.post(
            "http://127.0.0.1:5173/api/voice/transcribe",
            files={"audio": ("marathi.mp3", clip.audio_bytes, "audio/mpeg")},
            data={
                "preferred_language": "auto",
                "speech_language": "auto",
                "request_id": "live-e2e-stt-1",
            },
        )
        tr.raise_for_status()
        stt_data = tr.json()
        print("LIVE GROQ STT:", json.dumps(stt_data, ensure_ascii=False))

        # 2. Stream Marathi turn via /api/chat/stream -> Gemini + EdgeTTS + SQLite
        async with client.stream(
            "POST",
            "http://127.0.0.1:5173/api/chat/stream",
            json={
                "message": stt_data["transcript"],
                "preferred_language": "auto",
                "detected_input_language": stt_data["detected_language"],
                "include_audio": True,
            },
        ) as resp:
            resp.raise_for_status()
            raw = (await resp.aread()).decode("utf-8")

        done_lines = [
            line[5:].strip()
            for line in raw.splitlines()
            if line.startswith("data:") and '"conversation_id"' in line
        ]
        t1 = json.loads(done_lines[-1])
        conv_id = t1["conversation_id"]
        print(
            f"TURN 1: lang={t1['response_language']} voice={t1['voice_used']} "
            f"audio_b64_len={len(t1.get('audio_base64') or '')}"
        )
        print("TURN 1 REPLY:", t1["reply_text"])

        # 3. Follow-up in English -> continues in Marathi
        t2_resp = await client.post(
            "http://127.0.0.1:5173/api/chat/turn",
            json={
                "message": "Now give me three applications.",
                "conversation_id": conv_id,
                "preferred_language": "auto",
                "include_audio": False,
            },
        )
        t2_resp.raise_for_status()
        t2 = t2_resp.json()
        print(f"TURN 2: lang={t2['response_language']}")
        print("TURN 2 REPLY:", t2["reply_text"])

        # 4. Explicit switch ('English please.') -> switches to English with AI context intact
        t3_resp = await client.post(
            "http://127.0.0.1:5173/api/chat/turn",
            json={
                "message": "English please.",
                "conversation_id": conv_id,
                "preferred_language": "auto",
                "include_audio": False,
            },
        )
        t3_resp.raise_for_status()
        t3 = t3_resp.json()
        print(
            f"TURN 3: lang={t3['response_language']} switched={t3['switched_language']}"
        )
        print("TURN 3 REPLY:", t3["reply_text"])

        # Clean up test conversation from SQLite
        await client.delete(f"http://127.0.0.1:5173/api/conversations/{conv_id}")
        print("LIVE E2E COMPLETE!")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
