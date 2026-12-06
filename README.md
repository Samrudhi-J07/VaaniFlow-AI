# VaaniFlow AI

**Multilingual Voice-First AI Assistant (English, Hindi, Marathi, Hinglish / Minglish)**

VaaniFlow AI combines live voice synthesis, speech transcription, grounded web search, AI Image Studio, conversation memory, Google OAuth, and server-verified Razorpay INR billing in a unified React + FastAPI architecture.

---

## Architecture Highlights

- **Voice-First UI (`frontend/`)**: React + Vite + TypeScript + Tailwind CSS with `VoiceOrb` state machine (`Idle` → `Listening` → `Processing` → `Speaking`), Web Audio silence detection, instant barge-in interruption, AI Image Studio, Plans & Pricing modal with Razorpay Standard Checkout, and Creator Admin Dashboard.
- **Modular Backend (`backend/`)**: FastAPI orchestrator over swappable `Protocol` adapters (`STTProvider`, `LLMProvider`, `TTSProvider`, `SearchProvider`, `ImageGenerationProvider`), `aiosqlite` persistence, centralized `entitlements.py` enforcement, Google OAuth, and HMAC-verified Razorpay checkout + webhooks.
- **Zero Secrets in Frontend**: All LLM keys, OAuth secrets, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` stay strictly inside `backend/.env`.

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

Edit `backend/.env` and configure:
- `GEMINI_API_KEY` (Google AI Studio)
- `GROQ_API_KEY` (optional for `STT_PROVIDER=groq`)
- `TAVILY_API_KEY` (optional for `SEARCH_PROVIDER=tavily`)
- `OWNER_EMAIL` (your verified creator email — grants lifetime server-side Creator privileges & Admin access without payment)
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (from Google Cloud Console → OAuth 2.0 Web Client)
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (Test Mode `rzp_test_...` by default)

Run the backend:
```powershell
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend Setup

```powershell
cd frontend
copy .env.example .env
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

---

## Razorpay Billing Setup (Test Mode First)

VaaniFlow uses **Razorpay Standard Checkout (Orders API)** as **fixed-duration prepaid memberships** (`30 days` Monthly / `365 days` Yearly with 20% off):
- **Free**: 15 chats/day · 3 images/day (Guests: 5 turns total)
- **Pro**: ₹299 / 30 days or ₹2,870 / 365 days (250 chats/day · 40 images/day)
- **Ultra**: ₹699 / 30 days or ₹6,690 / 365 days (1,500 chats/day · 200 images/day)
- **Creator**: ₹0 Lifetime (`OWNER_EMAIL` server-enforced)

1. Switch Razorpay Dashboard to **Test Mode**.
2. Go to **Account & Settings → API Keys → Generate Test Key** and put `RAZORPAY_KEY_ID` (`rzp_test_...`) and `RAZORPAY_KEY_SECRET` into `backend/.env`.
3. Go to **Developers → Webhooks → Add New Webhook**:
   - **Webhook URL**: `https://<your-backend-host>/api/billing/webhook/razorpay` (use `ngrok http 8000` for local webhook testing)
   - **Events**: `payment.captured`, `payment.failed`, `subscription.activated`, `subscription.charged`, `subscription.cancelled`, `subscription.halted`
   - Put the Webhook Secret into `RAZORPAY_WEBHOOK_SECRET` in `backend/.env`.
4. Only switch `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` to **Live Mode** (`rzp_live_...`) after KYC activation and full Test Mode verification.

---

## Swapping Providers

Change these variables in `backend/.env`:
- `LLM_PROVIDER`: `gemini` | `openai_compat`
- `STT_PROVIDER`: `groq` | `gemini` | `openai_compat`
- `TTS_PROVIDER`: `edge` | `none`
- `SEARCH_PROVIDER`: `tavily` | `ddg` | `none`

---

## Running Tests

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

```powershell
cd frontend
npx tsc --noEmit
npm run build
```
