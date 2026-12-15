import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

DATABASE_URL: str = os.getenv("DATABASE_URL", "").strip()
SQLITE_PATH: str = os.getenv("SQLITE_PATH", str(DATA_DIR / "aureo.db"))

JWT_SECRET: str = os.getenv("JWT_SECRET", "aureo-dev-jwt-secret-change-in-vps-2026")
JWT_EXPIRES_HOURS: int = int(os.getenv("JWT_EXPIRES_HOURS", "168"))

ANTHROPIC_API_KEY: str = os.getenv("ANTHROPIC_API_KEY", "").strip()
ANTHROPIC_MODEL: str = os.getenv("ANTHROPIC_MODEL", "claude-sonnet-4-20250514").strip()

N8N_WEBHOOK_SECRET: str = os.getenv("N8N_WEBHOOK_SECRET", "aureo-dev-webhook-secret").strip()

CORS_ORIGINS: list[str] = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "*").split(",")
    if origin.strip()
]

ALLOW_PUBLIC_REGISTRATION: bool = os.getenv("ALLOW_PUBLIC_REGISTRATION", "false").strip().lower() == "true"
ALLOW_DEMO_SHORTCUT: bool = os.getenv("ALLOW_DEMO_SHORTCUT", "false").strip().lower() == "true"

VAULT_STORAGE_DIR: Path = Path(os.getenv("VAULT_STORAGE_DIR", str(DATA_DIR / "vault")))
VAULT_STORAGE_DIR.mkdir(parents=True, exist_ok=True)
MAX_UPLOAD_BYTES: int = 15 * 1024 * 1024

FRONTEND_DIST_DIR = BASE_DIR.parent / "frontend" / "dist"
FRONTEND_PUBLIC_DIR = BASE_DIR.parent / "frontend" / "public"
STATIC_FALLBACK_DIR = BASE_DIR / "static"
