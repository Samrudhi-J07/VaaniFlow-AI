"""Application configuration loaded from environment variables."""

from functools import lru_cache
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for VaaniFlow AI."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,https://vaani-flow-ai.vercel.app"
    sqlite_db_path: str = "vaaniflow.db"

    llm_provider: Literal["gemini", "openai_compat"] = "gemini"
    stt_provider: Literal["groq", "gemini", "openai_compat"] = "groq"
    tts_provider: Literal["edge", "openai_compat", "none"] = "edge"
    search_provider: Literal["tavily", "ddg", "none"] = "tavily"
    image_provider: Literal["auto", "gemini", "pollinations", "openai_compat", "none"] = "auto"

    tts_rate: str = "+0%"
    openai_compat_tts_model: str = "tts-1"
    openai_compat_tts_voice: str = "alloy"

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_image_model: str = "gemini-2.5-flash-image"
    pollinations_image_model: str = ""
    pollinations_api_key: str = ""

    groq_api_key: str = ""
    groq_whisper_model: str = "whisper-large-v3-turbo"

    openai_compat_base_url: str = "https://api.openai.com/v1"
    openai_compat_api_key: str = ""
    openai_compat_model: str = "gpt-4o-mini"
    openai_compat_stt_model: str = "whisper-1"
    openai_compat_image_model: str = "dall-e-3"

    tavily_api_key: str = ""

    max_audio_bytes: int = 10 * 1024 * 1024  # 10 MB
    min_audio_bytes: int = 1200  # Below ~1.2 KB is typically empty/clipped
    image_upload_dir: str = ""
    max_image_bytes: int = 10 * 1024 * 1024  # 10 MB per image
    max_images_per_turn: int = 4
    max_text_chars: int = 2000
    history_context_turns: int = 10
    quick_history_turns: int = 6
    max_history_chars: int = 12000
    quick_max_history_chars: int = 4500
    llm_max_output_tokens: int = 1024
    llm_max_retries: int = 1
    rate_limit_per_minute: int = 30
    provider_timeout_seconds: float = 25.0
    search_rate_limit_per_minute: int = 12
    search_timeout_seconds: float = 10.0
    image_gen_timeout_seconds: float = 35.0

    # Authentication & Guest / Tier Access
    auth_secret: str = "vaaniflow-local-dev-secret-change-in-production"
    owner_email: str = ""
    owner_bootstrap_password: str = ""
    owner_name: str = "VaaniFlow Creator"
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = ""
    guest_max_turns: int = 5

    # Plans & Daily Usage Limits
    free_daily_chat_limit: int = 15
    free_daily_image_limit: int = 3
    pro_daily_chat_limit: int = 250
    pro_daily_image_limit: int = 40
    ultra_daily_chat_limit: int = 1500
    ultra_daily_image_limit: int = 200

    # India Billing — Razorpay Configuration (optional; required for live checkout)
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""

    @field_validator("cors_origins", mode="before")
    @classmethod
    def normalize_cors(cls, value: str) -> str:
        return value.strip()

    @property
    def cors_origin_list(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
