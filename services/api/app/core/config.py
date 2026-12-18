from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

_ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    """Application settings loaded from environment variables (never hardcoded secrets)."""

    model_config = SettingsConfigDict(
        env_file=str(_ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Studio3D AI API"
    environment: str = "development"
    cors_origins: str = "http://localhost:3000"

    database_url: str = "sqlite+aiosqlite:///./studio3d.db"
    redis_url: str = ""

    # Free-first AI Providers
    pollinations_enabled: bool = True
    pollinations_api_key: str = ""
    cloudflare_account_id: str = ""
    cloudflare_api_token: str = ""
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-20b"
    gemini_text_model: str = "gemini-3-flash-preview"
    google_ai_api_key: str = ""  # Gemini Flash free tier (text) + paid Imagen/Veo if enabled

    # Paid AI Providers (disabled by default; never auto-selected)
    enable_paid_providers: bool = False
    explabs_api_key: str = ""
    explabs_base_url: str = "https://api.experientiallabs.ai/v1"
    explabs_catalog_ttl_sec: int = 1800
    explabs_credits_ttl_sec: int = 30
    openai_api_key: str = ""
    runway_api_key: str = ""
    kling_api_key: str = ""
    luma_api_key: str = ""
    pika_api_key: str = ""
    stability_api_key: str = ""
    bfl_flux_api_key: str = ""
    local_ai_base_url: str = ""
    local_ai_api_key: str = ""

    # Rendering & generation queue limits (no arbitrary clip-count limit)
    render_timeout_sec: int = 300
    max_concurrent_renders: int = 2
    max_timeline_duration_sec: float = 1800.0
    max_render_pixel_seconds: int = 3840 * 2160 * 600
    generation_timeout_sec: int = 120
    max_concurrent_generations: int = 2
    generation_max_attempts: int = 2
    default_quota_cooldown_sec: int = 60
    cloudflare_daily_neuron_limit: int = 10000

    payments_enabled: bool = False
    stripe_secret_key: str = ""
    stripe_webhook_secret: str = ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
