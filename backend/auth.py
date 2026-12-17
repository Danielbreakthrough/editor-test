"""auth.py — registration, login and JWT session tokens."""

import datetime
import re

import jwt
from passlib.context import CryptContext

import config
from database import DuplicateUser, create_user, get_user, update_password_hash

SECRET_KEY = config.AUTH_SECRET
TOKEN_EXPIRY_HOURS = config.TOKEN_EXPIRY_HOURS
pwd_context = CryptContext(schemes=["argon2"], deprecated="auto")

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")
_MAX_PASSWORD = 128


def _normalise(email: str) -> str:
    return (email or "").strip().lower()


def register_user(email: str, password: str) -> dict:
    email = _normalise(email)
    if len(email) > 320 or not _EMAIL_RE.match(email):
        return {"success": False, "status": 400, "message": "Enter a valid email address."}
    if len(password) < 8:
        return {"success": False, "status": 400, "message": "Password must be at least 8 characters."}
    if len(password) > _MAX_PASSWORD:
        return {"success": False, "status": 400, "message": f"Password must be at most {_MAX_PASSWORD} characters."}
    if get_user(email):
        return {"success": False, "status": 409, "message": "An account with this email already exists."}
    try:
        create_user(email, pwd_context.hash(password))
    except DuplicateUser:
        return {"success": False, "status": 409, "message": "An account with this email already exists."}
    return {"success": True, "message": "Account created.", "token": _generate_token(email), "email": email}


def login_user(email: str, password: str) -> dict:
    email = _normalise(email)
    user = get_user(email)
    # Same message whether the email or the password is wrong: don't leak which accounts exist.
    if not user or len(password) > _MAX_PASSWORD or not pwd_context.verify(password, user["password_hash"]):
        return {"success": False, "status": 401, "message": "Invalid email or password."}
    if user.get("status") != "active":
        return {"success": False, "status": 403, "message": "This account is suspended. Contact support for help."}
    if pwd_context.needs_update(user["password_hash"]):
        update_password_hash(email, pwd_context.hash(password))
    return {"success": True, "message": "Login successful.", "token": _generate_token(email), "email": email}


def verify_token(token: str) -> dict:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=["HS256"])
        return {"success": True, "email": payload["email"]}
    except jwt.ExpiredSignatureError:
        return {"success": False, "message": "Session expired, please log in again."}
    except (jwt.InvalidTokenError, KeyError):
        return {"success": False, "message": "Invalid session token."}


def _generate_token(email: str) -> str:
    now = datetime.datetime.now(datetime.timezone.utc)
    payload = {
        "email": email,
        "iat": now,
        "exp": now + datetime.timedelta(hours=TOKEN_EXPIRY_HOURS),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm="HS256")
