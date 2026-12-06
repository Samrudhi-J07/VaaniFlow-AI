# 🎙️ VaaniFlow AI

### Multilingual Voice-First AI Assistant

<p align="center">
  <strong>Speak naturally. Think intelligently. Experience AI beyond text.</strong>
</p>

<p align="center">
  English • Hindi • Marathi • Hinglish • Minglish
</p>

<p align="center">
  <a href="https://vaani-flow-ai.vercel.app/">🌐 Live Demo</a> ·
  <a href="https://github.com/Samrudhi-J07/VaaniFlow-AI">💻 GitHub Repository</a> ·
  <a href="https://drive.google.com/file/d/1YjLwT_rwe5IfjBZjWEq_Xwws1xBrI2uk/view?usp=sharing">🎥 Demo Video</a> ·
  <a href="https://drive.google.com/file/d/1UGDGoBj0PsNFNBnuJfj3stNJs7ZIh7-f/view?usp=sharing">📊 Pitch Deck</a>
</p>

---

## 🌟 Overview

**VaaniFlow AI** is a multilingual, voice-first intelligent assistant designed to make human–AI interaction more natural, expressive, and accessible.

Built using **React, TypeScript, and FastAPI**, it combines conversational AI, speech recognition, text-to-speech, web search, image generation, authentication, conversation management, and prepaid memberships in a unified application.

Rather than relying exclusively on text prompts, VaaniFlow makes voice a primary interface for interacting with AI, creating a more intuitive and engaging conversational experience.

## ✨ Features

| Feature | Description |
|---|---|
| 🎙️ Voice-First Interaction | Interactive voice assistant with listening, processing, and speaking states |
| 🌍 Multilingual Conversations | Supports English, Hindi, Marathi, Hinglish, and Minglish |
| 🧠 AI Conversations | Streaming AI responses powered by Google Gemini |
| 🗣️ Speech Recognition | Speech-to-text transcription through configurable providers |
| 🔊 Text-to-Speech | Spoken AI responses using Edge TTS |
| ⚡ Barge-In | Interrupt ongoing AI speech and continue the conversation |
| 🔎 Web Search | Search-assisted responses using Tavily or DuckDuckGo |
| 🎨 AI Image Studio | AI-powered image generation |
| 💬 Conversation Management | Search, rename, pin, delete, and export conversations |
| 🔐 Authentication | Email/password, Google OAuth, and guest access |
| 🧩 Conversation Memory | Optional conversational memory |
| 💳 Membership System | Razorpay-integrated prepaid membership plans |
| 🛡️ Creator Dashboard | Owner-configured administrative functionality |
| 📱 Responsive Interface | Glassmorphism UI with interactive Three.js voice visualization |

---

## 🎥 Project Demo

**Explore VaaniFlow AI in action:**

- 🌐 [Try the Live Application](https://vaani-flow-ai.vercel.app/)
- 🎥 [Watch the Demo Video](https://drive.google.com/file/d/1YjLwT_rwe5IfjBZjWEq_Xwws1xBrI2uk/view?usp=sharing)
- 📊 [View the Pitch Deck](https://drive.google.com/file/d/1UGDGoBj0PsNFNBnuJfj3stNJs7ZIh7-f/view?usp=sharing)

## 🖼️ Application Preview

<p align="center">
  <img src="docs/screenshots/vaaniflow-dashboard.png" alt="VaaniFlow AI Dashboard" width="90%">
</p>

<p align="center">
  <em>VaaniFlow AI — Voice-driven conversational intelligence</em>
</p>

> Replace the screenshot above with an actual image saved at `docs/screenshots/vaaniflow-dashboard.png`.

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    A[User] --> B[React + TypeScript Frontend]
    B --> C[VoiceOrb & Conversation UI]
    C --> D[FastAPI Backend]
    D --> E[AI Provider Adapters]
    E --> F[LLM Provider]
    E --> G[Speech Recognition]
    E --> H[Text-to-Speech]
    E --> I[Web Search]
    E --> J[Image Generation]
    D --> K[SQLite Persistence]
    D --> L[Authentication & Entitlements]
    D --> M[Razorpay Billing]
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

VaaniFlow uses a configurable provider architecture to separate AI capabilities from core application logic.

| Provider Interface | Responsibility |
|---|---|
| `LLMProvider` | AI response generation |
| `STTProvider` | Speech-to-text transcription |
| `TTSProvider` | Text-to-speech synthesis |
| `SearchProvider` | Web search integration |
| `ImageGenerationProvider` | AI image generation |

Example provider configuration:

```env
LLM_PROVIDER=gemini
STT_PROVIDER=groq
TTS_PROVIDER=edge
SEARCH_PROVIDER=ddg
```

Alternative providers depend on the implementations available in the project.

---

## 💳 Membership Plans

VaaniFlow includes prepaid membership plans with backend-enforced usage entitlements.

| Plan | Price | Chat Limit | Image Limit |
|---|---:|---:|---:|
| Free | ₹0 | 15/day | 3/day |
| Pro Monthly | ₹299 / 30 days | 250/day | 40/day |
| Pro Yearly | ₹2,870 / 365 days | 250/day | 40/day |
| Ultra Monthly | ₹699 / 30 days | 1,500/day | 200/day |
| Ultra Yearly | ₹6,690 / 365 days | 1,500/day | 200/day |
| Creator | ₹0 Lifetime | Owner privileges | Owner privileges |

Guest access is limited to five total turns.

> Usage limits and privileges are validated on the backend rather than relying exclusively on frontend restrictions.

---

## 🔐 Security

Security considerations implemented in the application include:

- Server-side handling of sensitive API credentials.
- Exclusion of private environment variables from frontend bundles.
- Razorpay checkout signature verification.
- Webhook HMAC validation.
- User-scoped conversation access.
- Centralized entitlement enforcement.
- Server-side creator authorization.

**Never commit `.env` files, API keys, OAuth secrets, or payment credentials to version control.**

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

### 2. Set Up the Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```

Configure your backend environment variables in `backend/.env`.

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

### 3. Set Up the Frontend

Open another terminal:

```powershell
cd frontend
copy .env.example .env
npm install
npm run dev
```

Configure the frontend API base URL according to `frontend/.env.example`.

Open:

```text
http://localhost:5173
```

---

## 💰 Razorpay Integration

VaaniFlow integrates Razorpay Standard Checkout for prepaid membership purchases.

### Test Mode Setup

1. Enable Razorpay Test Mode.
2. Generate test API credentials.
3. Configure the backend environment variables.
4. Set up the webhook endpoint:

   ```text
   /api/billing/webhook/razorpay
   ```

5. Configure the required payment events.
6. Test checkout, payment signature verification, webhook handling, and entitlement activation.
7. Switch to Live Mode only after completing account verification and activation requirements.

For local webhook testing, use a secure tunneling service such as ngrok.

---

## 🧪 Testing

### Backend Tests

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

*Directory names may vary depending on the current repository implementation.*

---

## 🔮 Future Scope

- Expanded Indian language support.
- More natural speech synthesis and reduced conversational latency.
- Additional interchangeable AI providers.
- Personalized AI workflows and assistant capabilities.
- Improved accessibility and voice-first interaction.
- Advanced conversational context and memory.

---

## 🎯 Vision

VaaniFlow AI aims to transform AI interaction from typing into a tool to having a natural conversation.

**A multilingual, expressive, and accessible AI experience — powered by your voice.**

---

## 👩‍💻 Created By

**Samrudhi Jadhav**

AI & Data Science | AI/ML | Generative AI | Full-Stack AI Applications

- [GitHub](https://github.com/Samrudhi-J07)
- [Portfolio](https://samrudhi-j07.github.io/portfolio/)

---

<p align="center">
  ⭐ If you find VaaniFlow AI interesting, consider starring the repository!
</p>

<p align="center">
  <strong>Built with ❤️ for a more conversational AI future.</strong>
</p>
