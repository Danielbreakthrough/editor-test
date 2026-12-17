"""
config.py
Central configuration. Every tunable comes from an environment variable so the
same image runs locally, in CI and in production without code changes.
"""

import logging
import os


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        logging.getLogger(__name__).warning("Ignoring non-numeric %s", name)
        return default


def _bool(name: str, default: bool = False) -> bool:
    return os.getenv(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


# ---- Application ---------------------------------------------------------
APP_NAME = "DocNaija API"
APP_VERSION = "2.0.0"
APP_ENV = os.getenv("APP_ENV", "production" if os.getenv("VERCEL_ENV") == "production" else "development").strip().lower()
IS_PRODUCTION = APP_ENV == "production"
LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO").upper()

# ---- CORS ----------------------------------------------------------------
FRONTEND_ORIGINS = [
    origin.strip()
    for origin in os.getenv("FRONTEND_ORIGINS", "http://localhost:3000").split(",")
    if origin.strip()
]

# ---- Storage -------------------------------------------------------------
UPLOAD_DIR = os.path.abspath(os.getenv("UPLOAD_DIR", "uploads"))
OUTPUT_DIR = os.path.abspath(os.getenv("OUTPUT_DIR", "converted_files"))
os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(OUTPUT_DIR, exist_ok=True)

# PDF editor sessions (each keeps every saved version so undo/redo is instant).
SESSION_DIR = os.path.join(OUTPUT_DIR, "editor_sessions")
os.makedirs(SESSION_DIR, exist_ok=True)

# Files older than this are swept away by the background janitor.
FILE_TTL_MINUTES = _int("FILE_TTL_MINUTES", 30)
SESSION_TTL_MINUTES = _int("SESSION_TTL_MINUTES", 180)   # idle time before an editing session is removed
MAX_EDITOR_VERSIONS = _int("MAX_EDITOR_VERSIONS", 60)    # undo depth per session
MAX_EDITOR_PAGES = _int("MAX_EDITOR_PAGES", 300)

# ---- Limits --------------------------------------------------------------
MAX_UPLOAD_MB = _int("MAX_UPLOAD_MB", 50)               # per document / image
MAX_VIDEO_UPLOAD_MB = _int("MAX_VIDEO_UPLOAD_MB", 300)  # per video
MAX_FILES_PER_REQUEST = _int("MAX_FILES_PER_REQUEST", 30)
# Hard ceiling for any single request body (checked from Content-Length).
MAX_REQUEST_MB = _int("MAX_REQUEST_MB", max(MAX_VIDEO_UPLOAD_MB, MAX_UPLOAD_MB * 4) + 20)

# ---- Rate limiting (per client IP, per minute) ---------------------------
RATE_LIMIT_PER_MINUTE = _int("RATE_LIMIT_PER_MINUTE", 60)
AUTH_RATE_LIMIT_PER_MINUTE = _int("AUTH_RATE_LIMIT_PER_MINUTE", 10)
EDITOR_RATE_LIMIT_PER_MINUTE = _int("EDITOR_RATE_LIMIT_PER_MINUTE", 300)  # the editor makes several small calls per change
# Set to true only when running behind a trusted reverse proxy (Render, Nginx…)
# so the real client IP is read from X-Forwarded-For.
TRUST_PROXY = _bool("TRUST_PROXY", False)

# ---- Auth ----------------------------------------------------------------
_DEV_SECRET = "local-development-change-me"
AUTH_SECRET = os.getenv("AUTH_SECRET", "").strip()
if not AUTH_SECRET:
    if IS_PRODUCTION:
        raise RuntimeError("AUTH_SECRET must be set when APP_ENV=production.")
    AUTH_SECRET = _DEV_SECRET
TOKEN_EXPIRY_HOURS = _int("TOKEN_EXPIRY_HOURS", 24 * 7)

# ---- Payments (Paystack) -------------------------------------------------
PAYSTACK_SECRET_KEY = os.getenv("PAYSTACK_SECRET_KEY", "").strip()
PAYSTACK_CALLBACK_URL = os.getenv("PAYSTACK_CALLBACK_URL", "").strip()
ADMIN_SETUP_KEY = os.getenv("ADMIN_SETUP_KEY", "").strip()
DOWNLOAD_FEE_NAIRA = _int("DOWNLOAD_FEE_NAIRA", 500)

# ---- Database ------------------------------------------------------------
def _database_url() -> str:
    url = os.getenv("DATABASE_URL", "sqlite:///./docnaija.db").strip()
    # Render/Heroku hand out "postgres://", which SQLAlchemy 2 rejects.
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    return url


DATABASE_URL = _database_url()
