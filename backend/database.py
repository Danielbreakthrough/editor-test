"""Small raw-SQL store for accounts, access settings, and billing records."""

from __future__ import annotations

import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

import config


class DuplicateUser(Exception):
    pass


def _is_postgres() -> bool:
    return config.DATABASE_URL.startswith(("postgres://", "postgresql://"))


@contextmanager
def _connect():
    if _is_postgres():
        import psycopg
        from psycopg.rows import dict_row

        with psycopg.connect(config.DATABASE_URL, row_factory=dict_row) as connection:
            yield connection
        return

    prefix = "sqlite:///"
    if not config.DATABASE_URL.startswith(prefix):
        raise RuntimeError("DATABASE_URL must use PostgreSQL or SQLite.")
    path = config.DATABASE_URL[len(prefix):]
    if not os.path.isabs(path):
        path = os.path.abspath(path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    connection = sqlite3.connect(path, timeout=15)
    connection.row_factory = sqlite3.Row
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def _sql(statement: str) -> str:
    return statement.replace("?", "%s") if _is_postgres() else statement


def _one(statement: str, params=()):
    with _connect() as connection:
        row = connection.execute(_sql(statement), params).fetchone()
        return dict(row) if row is not None else None


def _all(statement: str, params=()):
    with _connect() as connection:
        return [dict(row) for row in connection.execute(_sql(statement), params).fetchall()]


def _execute(statement: str, params=()):
    with _connect() as connection:
        cursor = connection.execute(_sql(statement), params)
        return cursor.rowcount


def initialize_database():
    if config.IS_PRODUCTION and not _is_postgres():
        raise RuntimeError("Production requires DATABASE_URL to point to PostgreSQL.")
    statements = [
        """CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'user',
            status TEXT NOT NULL DEFAULT 'active',
            created_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS plans (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            amount_naira INTEGER NOT NULL,
            billing_interval TEXT NOT NULL,
            paystack_plan_code TEXT,
            active TEXT NOT NULL DEFAULT 'true',
            updated_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS subscriptions (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            plan_id TEXT NOT NULL,
            status TEXT NOT NULL,
            current_period_end TEXT,
            paystack_subscription_code TEXT,
            paystack_email_token TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS payment_attempts (
            reference TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            plan_id TEXT NOT NULL,
            amount_kobo INTEGER NOT NULL,
            currency TEXT NOT NULL,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            verified_at TEXT
        )""",
        """CREATE TABLE IF NOT EXISTS payment_events (
            event_id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL
        )""",
    ]
    with _connect() as connection:
        for statement in statements:
            connection.execute(statement)
        now = _now()
        connection.execute(
            _sql("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING"),
            ("payment_enabled", "false", now),
        )
        connection.execute(
            _sql("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING"),
            ("admin_bootstrap_complete", "false", now),
        )
        connection.execute(
            _sql("INSERT INTO plans (id, name, amount_naira, billing_interval, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING"),
            ("monthly", "Monthly", config.DOWNLOAD_FEE_NAIRA, "monthly", now),
        )


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def create_user(email: str, password_hash: str) -> str:
    user_id = str(uuid.uuid4())
    try:
        _execute(
            "INSERT INTO users (id, email, password_hash, role, status, created_at) VALUES (?, ?, ?, 'user', 'active', ?)",
            (user_id, email, password_hash, _now()),
        )
    except Exception as error:
        if "unique" in str(error).lower() or "duplicate key" in str(error).lower():
            raise DuplicateUser from error
        raise
    return user_id


def get_user(email: str):
    return _one("SELECT * FROM users WHERE email = ?", (email,))


def get_user_by_id(user_id: str):
    return _one("SELECT * FROM users WHERE id = ?", (user_id,))


def update_password_hash(email: str, password_hash: str):
    return _execute("UPDATE users SET password_hash = ? WHERE email = ?", (password_hash, email))


def set_setting(key: str, value: str):
    _execute(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        (key, value, _now()),
    )


def get_setting(key: str, default: str = "") -> str:
    row = _one("SELECT value FROM settings WHERE key = ?", (key,))
    return row["value"] if row else default


def get_plan(plan_id: str = "monthly"):
    return _one("SELECT * FROM plans WHERE id = ?", (plan_id,))


def update_plan_amount(amount_naira: int, paystack_plan_code: str | None = None):
    _execute(
        "UPDATE plans SET amount_naira = ?, paystack_plan_code = ?, updated_at = ? WHERE id = 'monthly'",
        (amount_naira, paystack_plan_code, _now()),
    )


def list_users():
    return _all(
        """SELECT u.id, u.email, u.role, u.status, u.created_at,
                  s.status AS subscription_status, s.current_period_end
           FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id
             AND s.id = (SELECT s2.id FROM subscriptions s2 WHERE s2.user_id = u.id
                         ORDER BY s2.created_at DESC LIMIT 1)
           ORDER BY u.created_at DESC"""
    )


def update_user_status(user_id: str, status: str):
    return _execute("UPDATE users SET status = ? WHERE id = ?", (status, user_id))


def update_user_role(user_id: str, role: str):
    return _execute("UPDATE users SET role = ? WHERE id = ?", (role, user_id))


def count_admins() -> int:
    row = _one("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND status = 'active'")
    return int(row["count"])


def claim_first_admin(user_id: str) -> bool:
    with _connect() as connection:
        if _is_postgres():
            connection.execute("SELECT value FROM settings WHERE key = 'admin_bootstrap_complete' FOR UPDATE")
        else:
            connection.execute("BEGIN IMMEDIATE")
        row = connection.execute(_sql("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'" )).fetchone()
        if int(row["count"]) > 0:
            return False
        changed = connection.execute(
            _sql("UPDATE users SET role = 'admin' WHERE id = ? AND status = 'active'"), (user_id,)
        ).rowcount
        if changed != 1:
            return False
        connection.execute(
            _sql("UPDATE settings SET value = 'true', updated_at = ? WHERE key = 'admin_bootstrap_complete'"),
            (_now(),),
        )
        return True


def get_latest_subscription(user_id: str):
    return _one("SELECT * FROM subscriptions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1", (user_id,))


def list_subscriptions():
    return _all(
        """SELECT s.*, u.email, p.name AS plan_name, p.amount_naira
           FROM subscriptions s JOIN users u ON u.id = s.user_id
           JOIN plans p ON p.id = s.plan_id
           ORDER BY s.created_at DESC"""
    )


def create_payment_attempt(reference: str, user_id: str, plan_id: str, amount_kobo: int):
    _execute(
        "INSERT INTO payment_attempts (reference, user_id, plan_id, amount_kobo, currency, status, created_at) VALUES (?, ?, ?, ?, 'NGN', 'pending', ?)",
        (reference, user_id, plan_id, amount_kobo, _now()),
    )


def get_payment_attempt(reference: str):
    return _one("SELECT * FROM payment_attempts WHERE reference = ?", (reference,))


def fulfill_payment(reference: str, period_end: str) -> bool:
    now = _now()
    with _connect() as connection:
        updated = connection.execute(
            _sql("UPDATE payment_attempts SET status = 'success', verified_at = ? WHERE reference = ? AND status = 'pending'"),
            (now, reference),
        ).rowcount
        if updated != 1:
            return False
        attempt = connection.execute(
            _sql("SELECT user_id, plan_id FROM payment_attempts WHERE reference = ?"), (reference,)
        ).fetchone()
        current = connection.execute(
            _sql("SELECT id, status FROM subscriptions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1"),
            (attempt["user_id"],),
        ).fetchone()
        if current and current["status"] == "active":
            connection.execute(
                _sql("UPDATE subscriptions SET current_period_end = ?, updated_at = ? WHERE id = ?"),
                (period_end, now, current["id"]),
            )
        else:
            connection.execute(
                _sql("INSERT INTO subscriptions (id, user_id, plan_id, status, current_period_end, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?, ?)"),
                (str(uuid.uuid4()), attempt["user_id"], attempt["plan_id"], period_end, now, now),
            )
    return True


def create_or_renew_subscription(user_id: str, plan_id: str, period_end: str, subscription_code=None, email_token=None):
    now = _now()
    current = get_latest_subscription(user_id)
    subscription_id = current["id"] if current and current["status"] == "active" else str(uuid.uuid4())
    if current and current["status"] == "active":
        _execute(
            "UPDATE subscriptions SET current_period_end = ?, paystack_subscription_code = COALESCE(?, paystack_subscription_code), paystack_email_token = COALESCE(?, paystack_email_token), updated_at = ? WHERE id = ?",
            (period_end, subscription_code, email_token, now, subscription_id),
        )
    else:
        _execute(
            "INSERT INTO subscriptions (id, user_id, plan_id, status, current_period_end, paystack_subscription_code, paystack_email_token, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?)",
            (subscription_id, user_id, plan_id, period_end, subscription_code, email_token, now, now),
        )
    return subscription_id


def update_subscription_status(subscription_id: str, status: str):
    return _execute("UPDATE subscriptions SET status = ?, updated_at = ? WHERE id = ?", (status, _now(), subscription_id))


def find_subscription_by_provider_code(code: str):
    return _one("SELECT * FROM subscriptions WHERE paystack_subscription_code = ?", (code,))


def attach_subscription_provider(subscription_id: str, code: str | None, email_token: str | None):
    return _execute(
        "UPDATE subscriptions SET paystack_subscription_code = ?, paystack_email_token = ?, updated_at = ? WHERE id = ?",
        (code, email_token, _now(), subscription_id),
    )


def record_payment_event(event_id: str) -> bool:
    try:
        _execute("INSERT INTO payment_events (event_id, created_at) VALUES (?, ?)", (event_id, _now()))
        return True
    except Exception as error:
        if "unique" in str(error).lower() or "duplicate key" in str(error).lower():
            return False
        raise
