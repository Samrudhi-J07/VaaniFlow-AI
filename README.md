# 🎙️ VaaniFlow AI

### Multilingual Voice-First AI Assistant

<p align="center">
  <strong>Speak naturally. Think intelligently. Experience AI beyond text.</strong>
</p>

<p align="center">
  English • Hindi • Marathi • Hinglish • Minglish
</p>

<p align="center">
  <a href="https://vaani-flow-ai.vercel.app">🌐 Live Demo</a> ·
  <a href="https://github.com/Samrudhi-J07/VaaniFlow-AI">💻 GitHub Repository</a>
</p>

---

## 🌟 Overview

**VaaniFlow AI** is a multilingual, voice-first intelligent assistant designed to make human–AI interaction natural, expressive, and accessible.

It brings real-time voice interaction, speech transcription, AI-powered conversations, web search, image generation, conversation management, authentication, and prepaid memberships into a unified application built with **React and FastAPI**.

Instead of relying solely on text prompts, VaaniFlow makes speaking the primary interface for interacting with AI.

---

## ✨ Features

| Feature | Description |
|---|---|
| 🎙️ Voice-First Interaction | Interactive voice assistant with listening, processing, and speaking states |
| 🌍 Multilingual Support | Conversations in English, Hindi, Marathi, Hinglish, and Minglish |
| 🧠 AI Conversations | Streaming intelligent responses powered by Google Gemini |
| 🗣️ Speech Recognition | Voice transcription using configurable speech providers |
| 🔊 Text-to-Speech | Spoken AI responses using Edge TTS |
| ⚡ Instant Interruption | Barge-in support to interrupt ongoing speech |
| 🔎 Web Search | Search-assisted responses through Tavily or DuckDuckGo |
| 🎨 AI Image Studio | AI-powered image generation |
| 💬 Conversation Management | Search, rename, pin, delete, and export conversations |
| 🔐 Authentication | Email/password, Google OAuth, and guest access |
| 🧩 Conversation Memory | Optional memory functionality |
| 💳 INR Memberships | Razorpay-powered prepaid plans with server-side verification |
| 🛡️ Creator Dashboard | Administrative functionality for the project owner |
| 📱 Responsive UI | Modern glassmorphism interface with interactive Three.js voice visualization |

---

## 🖼️ Application Preview

<p align="center">
  <em>VaaniFlow AI — Voice-driven conversational intelligence</em>
</p>

<!-- Add screenshots or GIFs from your deployed application below -->

<p align="center">
  <img src="docs/screenshots/vaaniflow-dashboard.png" alt="VaaniFlow AI Dashboard" width="85%">
</p>

<p align="center">
  <em>Dashboard preview — replace the image path with your actual screenshot.</em>
</p>

### Experience the Interface

- 🎧 Voice interaction and transcription
- 💬 Streaming AI conversation
- 🌐 Search-assisted intelligence
- 🎨 AI Image Studio
- 💎 Plans and pricing

---

## 🏗️ Architecture

```mermaid
flowchart TD
    A["User"] --> B["React + TypeScript Frontend"]
    B --> C["VoiceOrb & Conversation UI"]
    C --> D["FastAPI Backend"]
    D --> E["AI Provider Adapters"]
    E --> F["LLM"]
    E --> G["Speech Recognition"]
    E --> H["Text-to-Speech"]
    E --> I["Web Search"]
    E --> J["Image Generation"]
    D --> K["SQLite Persistence"]
    D --> L["Authentication & Entitlements"]
    D --> M["Razorpay Billing"]
```

### Frontend

- React
- TypeScript
- Vite
- Tailwind CSS
- Three.js
- Web Audio API

### Backend

- Python
- FastAPI
- Uvicorn
- Pydantic
- SQLite
- aiosqlite

### AI & Integrations

- Google Gemini
- Groq Whisper
- Edge TTS
- Tavily
- DuckDuckGo
- Google OAuth
- Razorpay

---

## 🧩 Modular Provider Architecture

VaaniFlow uses configurable provider adapters to separate AI capabilities from application logic.

| Provider Interface | Responsibility |
|---|---|
| `LLMProvider` | AI response generation |
| `STTProvider` | Speech-to-text transcription |
| `TTSProvider` | Text-to-speech generation |
| `SearchProvider` | Web search |
| `ImageGenerationProvider` | AI image generation |

Configure providers through environment variables:

```env
LLM_PROVIDER=gemini
STT_PROVIDER=groq
TTS_PROVIDER=edge
SEARCH_PROVIDER=ddg
```

Supported alternatives depend on the provider implementations configured in the project.

---

## 💳 Membership Plans

VaaniFlow supports prepaid memberships with server-side entitlement enforcement.

| Plan | Price | Chat Limit | Image Limit |
|---|---:|---:|---:|
| Free | ₹0 | 15/day | 3/day |
| Pro Monthly | ₹299 / 30 days | 250/day | 40/day |
| Pro Yearly | ₹2,870 / 365 days | 250/day | 40/day |
| Ultra Monthly | ₹699 / 30 days | 1,500/day | 200/day |
| Ultra Yearly | ₹6,690 / 365 days | 1,500/day | 200/day |
| Creator | ₹0 Lifetime | Owner privileges | Owner privileges |

Guest access is limited to five total turns.

> Membership limits and privileges are enforced on the backend, not trusted solely to the frontend.

---

## 🔐 Security Highlights

- API credentials remain server-side.
- Sensitive environment variables are excluded from frontend bundles.
- Razorpay checkout signatures are verified server-side.
- Webhook events are validated using HMAC verification.
- Conversation data is scoped to authenticated users.
- Entitlements are checked centrally.
- Creator access is granted through server-side owner configuration.

**Never commit `.env` files, API keys, OAuth secrets, or payment secrets to GitHub.**

---

## 🚀 Getting Started

### Prerequisites

- Python 3.12+
- Node.js and npm
- Git
- API credentials for the providers you want to enable

### 1. Clone the Repository

```bash
git clone https://github.com/Samrudhi-J07/VaaniFlow-AI.git
cd VaaniFlow-AI
```

### 2. Configure the Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```

Configure your `backend/.env` with the required credentials.

Example:

```env
GEMINI_API_KEY=your_gemini_api_key
GROQ_API_KEY=your_groq_api_key
TAVILY_API_KEY=your_tavily_api_key

OWNER_EMAIL=your_verified_email

GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
GOOGLE_REDIRECT_URI=your_redirect_uri

RAZORPAY_KEY_ID=your_razorpay_key_id
RAZORPAY_KEY_SECRET=your_razorpay_key_secret
RAZORPAY_WEBHOOK_SECRET=your_webhook_secret
```

Start the backend:

```powershell
uvicorn app.main:app --reload --port 8000
```

### 3. Configure the Frontend

Open a new terminal:

```powershell
cd frontend
copy .env.example .env
npm install
npm run dev
```

Open:

```text
http://localhost:5173
```

Configure the frontend API base URL according to the variables documented in `frontend/.env.example`.

---

## 💰 Razorpay Configuration

VaaniFlow integrates Razorpay Standard Checkout using prepaid membership durations.

### Test Mode Setup

1. Enable Razorpay Test Mode.
2. Generate test API credentials.
3. Configure the backend environment variables.
4. Set up the webhook endpoint:

```text
/api/billing/webhook/razorpay
```

5. Configure the required payment events.
6. Test checkout, signature verification, entitlement activation, and webhook handling.
7. Switch to Live Mode only after completing verification and account activation requirements.

For local webhook testing, use a secure tunneling service such as ngrok.

---

## 🧪 Testing

### Backend

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

### Frontend Type Checking

```powershell
cd frontend
npx tsc --noEmit
```

### Production Build

```powershell
npm run build
```

---

## 📁 Project Structure

```text
VaaniFlow-AI/
│
├── backend/
│   ├── app/
│   ├── tests/
│   ├── requirements.txt
│   └── .env.example
│
├── frontend/
│   ├── src/
│   ├── public/
│   └── .env.example
│
├── docs/
│   └── screenshots/
│
├── .gitignore
└── README.md
```

*Directory names may vary depending on the current repository layout.*

---

## 🔮 Future Scope

- Expanded Indian-language support
- Improved voice naturalness and conversational latency
- More interchangeable AI providers
- Advanced personalized assistant workflows
- Enhanced accessibility and voice-first experiences

---

## 🎯 Vision

VaaniFlow AI aims to make AI interaction feel less like typing into a tool and more like having a natural conversation.

**A multilingual, expressive, and accessible AI experience—powered by your voice.**

---

## 👩‍💻 Created By

**Samrudhi Jadhav**

AI & Data Science | AI/ML | Generative AI | Full-Stack AI Applications

[GitHub](https://github.com/Samrudhi-J07) · [Portfolio](https://samrudhi-j07.github.io/portfolio/)

---

<p align="center">
  ⭐ If you find VaaniFlow AI interesting, consider starring the repository!
</p>
