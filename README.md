# VaaniFlow AI

**Homingo Hackathon Edition 01 — Track C2: Voice is the Interface**

VaaniFlow AI is a universal, multilingual, voice-first AI assistant supporting **English, Hindi, Marathi, and mixed-language (Hinglish / Minglish)** conversations with real-time web search grounding, barge-in speech interruption, conversation memory in SQLite, and graceful text fallback.

---

## Architecture Highlights

- **Voice-First UI (`frontend/`)**: React + Vite + TypeScript + Tailwind CSS featuring an interactive `VoiceOrb` state machine (`Idle` → `Listening` → `Processing` → `Speaking`), Web Audio silence detection, instant barge-in interruption, source-grounded answer badges (**Live Web Search** vs **Model Knowledge**), language preference selector, conversation history drawer, and automatic text fallback.
- **Modular Backend (`backend/`)**: FastAPI orchestrator sitting on top of swappable `Protocol` adapters (`STTProvider`, `LLMProvider`, `TTSProvider`, `SearchProvider`) and `aiosqlite` persistence.
- **Zero Secrets in Frontend**: All API keys stay strictly inside `backend/.env`.

---

## Quick Start

### 1. Backend Setup

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```

Edit `backend/.env` and add your API keys:
- `GEMINI_API_KEY` (from Google AI Studio — free tier available)
- `GROQ_API_KEY` (from Groq Console — free tier for fast Whisper STT; optional if using `STT_PROVIDER=gemini`)
- `TAVILY_API_KEY` (from Tavily — 1,000 free search credits/month; optional if using `SEARCH_PROVIDER=ddg`)

Run the backend:
```powershell
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend Setup

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

---

## Swapping Providers

Change these variables in `backend/.env` without modifying application code:
- `LLM_PROVIDER`: `gemini` | `openai_compat`
- `STT_PROVIDER`: `groq` | `gemini` | `openai_compat`
- `TTS_PROVIDER`: `edge` | `none`
- `SEARCH_PROVIDER`: `tavily` | `ddg` | `none`

---

## Running Tests

```powershell
cd backend
pytest
```

```powershell
cd frontend
npx tsc --noEmit
npm run build
```
