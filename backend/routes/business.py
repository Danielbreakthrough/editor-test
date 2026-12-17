import hashlib
import hmac
import json
import logging
import secrets
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Form, HTTPException, Request, Response
from pydantic import BaseModel, Field

import auth
import config
import database
from deps import limit_auth

logger = logging.getLogger(__name__)
router = APIRouter(tags=["accounts", "billing"])
SESSION_COOKIE = "docnaija_session"


def _cookie(response: Response, token: str | None):
    response.set_cookie(
        SESSION_COOKIE,
        token or "",
        max_age=config.TOKEN_EXPIRY_HOURS * 3600 if token else 0,
        httponly=True,
        secure=config.IS_PRODUCTION,
        samesite="lax",
        path="/",
    )


def current_user(request: Request):
    token = request.cookies.get(SESSION_COOKIE)
    authorization = request.headers.get("authorization", "")
    if not token and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Log in to continue.")
    verified = auth.verify_token(token)
    if not verified.get("success"):
        raise HTTPException(status_code=401, detail=verified.get("message", "Session expired."))
    user = database.get_user(verified["email"])
    if not user:
        raise HTTPException(status_code=401, detail="Session is no longer valid.")
    if user["status"] != "active":
        raise HTTPException(status_code=403, detail="This account is suspended. Contact support for help.")
    return user


def active_admin(user=Depends(current_user)):
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Administrator access required.")
    return user


def _subscription_is_active(user_id: str) -> bool:
    subscription = database.get_latest_subscription(user_id)
    if not subscription or subscription["status"] != "active":
        return False
    end = subscription.get("current_period_end")
    if not end:
        return False
    try:
        expires = datetime.fromisoformat(end)
    except ValueError:
        return False
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    return expires > datetime.now(timezone.utc)


def _paystack_request(path: str, method: str = "GET", payload: dict | None = None):
    if not config.PAYSTACK_SECRET_KEY:
        raise HTTPException(status_code=503, detail="Paystack is not configured. Add a test or live secret key before enabling payments.")
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(
        f"https://api.paystack.co{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {config.PAYSTACK_SECRET_KEY}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        logger.warning("Paystack request failed with status %s", error.code)
        raise HTTPException(status_code=502, detail="Payment provider could not complete the request.") from error
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=502, detail="Payment provider is temporarily unavailable.") from error
    if not isinstance(result, dict) or not result.get("status"):
        raise HTTPException(status_code=502, detail="Payment provider returned an invalid response.")
    return result.get("data") or {}


def _create_plan(amount_naira: int):
    data = _paystack_request(
        "/plan",
        "POST",
        {"name": "DocNaija Monthly", "interval": "monthly", "amount": amount_naira * 100, "currency": "NGN"},
    )
    code = data.get("plan_code")
    if not code:
        raise HTTPException(status_code=502, detail="Payment provider did not return a subscription plan.")
    return code


@router.post("/auth/register", dependencies=[Depends(limit_auth)])
def register(response: Response, email: str = Form(...), password: str = Form(...)):
    result = auth.register_user(email, password)
    if not result.get("success"):
        raise HTTPException(status_code=result.get("status", 400), detail=result["message"])
    user = database.get_user(result["email"])
    _cookie(response, result["token"])
    return {"success": True, "user": {"id": user["id"], "email": user["email"], "role": user["role"]}}


@router.post("/auth/login", dependencies=[Depends(limit_auth)])
def login(response: Response, email: str = Form(...), password: str = Form(...)):
    result = auth.login_user(email, password)
    if not result.get("success"):
        raise HTTPException(status_code=result.get("status", 401), detail=result["message"])
    user = database.get_user(result["email"])
    _cookie(response, result["token"])
    return {"success": True, "user": {"id": user["id"], "email": user["email"], "role": user["role"]}}


@router.get("/auth/me")
def me(user=Depends(current_user)):
    subscription = database.get_latest_subscription(user["id"])
    return {
        "id": user["id"],
        "email": user["email"],
        "role": user["role"],
        "subscription_status": subscription["status"] if subscription else "none",
        "subscription_active": _subscription_is_active(user["id"]),
    }


@router.post("/auth/logout")
def logout(response: Response):
    _cookie(response, None)
    return {"success": True}


@router.get("/admin/setup-status")
def admin_setup_status():
    return {"needs_setup": database.count_admins() == 0}


@router.post("/admin/bootstrap")
def bootstrap_admin(
    payload: dict,
    user=Depends(current_user),
):
    if database.count_admins() > 0:
        raise HTTPException(status_code=409, detail="An administrator is already configured.")
    if not config.ADMIN_SETUP_KEY:
        raise HTTPException(status_code=503, detail="Administrator setup is not configured on the server.")
    supplied = payload.get("setup_key")
    if not isinstance(supplied, str) or not secrets.compare_digest(supplied, config.ADMIN_SETUP_KEY):
        raise HTTPException(status_code=403, detail="The administrator setup key is invalid.")
    if not database.claim_first_admin(user["id"]):
        raise HTTPException(status_code=409, detail="Administrator setup has already been completed.")
    return {"success": True, "role": "admin"}


@router.get("/admin/overview")
def admin_overview(_=Depends(active_admin)):
    plan = database.get_plan()
    return {
        "users": database.list_users(),
        "subscriptions": database.list_subscriptions(),
        "payment_enabled": database.get_setting("payment_enabled", "false") == "true",
        "paystack_configured": bool(config.PAYSTACK_SECRET_KEY and config.PAYSTACK_CALLBACK_URL),
        "plan": {"id": plan["id"], "name": plan["name"], "amount_naira": plan["amount_naira"], "interval": plan["billing_interval"], "has_provider_plan": bool(plan["paystack_plan_code"])},
    }


class AdminSettings(BaseModel):
    amount_naira: int = Field(ge=50, le=10000000)
    payment_enabled: bool


@router.put("/admin/settings")
def update_admin_settings(payload: AdminSettings, _=Depends(active_admin)):
    current = database.get_plan()
    amount = int(payload.amount_naira)
    plan_code = current["paystack_plan_code"]
    amount_changed = amount != int(current["amount_naira"])

    if payload.payment_enabled:
        if not config.PAYSTACK_SECRET_KEY or not config.PAYSTACK_CALLBACK_URL:
            raise HTTPException(status_code=409, detail="Add Paystack secret and callback URL before turning payments on.")
        if amount_changed or not plan_code:
            plan_code = _create_plan(amount)
    elif amount_changed:
        plan_code = None

    database.update_plan_amount(amount, plan_code)
    database.set_setting("payment_enabled", "true" if payload.payment_enabled else "false")
    return {"success": True, "payment_enabled": payload.payment_enabled, "amount_naira": amount}


@router.patch("/admin/users/{user_id}")
def update_admin_user(user_id: str, payload: dict, actor=Depends(active_admin)):
    target = database.get_user_by_id(user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Account not found.")
    status = payload.get("status")
    role = payload.get("role")
    if status is not None:
        if status not in {"active", "suspended"}:
            raise HTTPException(status_code=400, detail="Status must be active or suspended.")
        if actor["id"] == user_id and status == "suspended":
            raise HTTPException(status_code=400, detail="You can’t suspend your own administrator account.")
        if target["role"] == "admin" and status == "suspended" and database.count_admins() <= 1:
            raise HTTPException(status_code=409, detail="Keep at least one active administrator.")
        database.update_user_status(user_id, status)
    if role is not None:
        if role not in {"user", "admin"}:
            raise HTTPException(status_code=400, detail="Role must be user or admin.")
        if target["role"] == "admin" and role == "user" and database.count_admins() <= 1:
            raise HTTPException(status_code=409, detail="Keep at least one administrator.")
        database.update_user_role(user_id, role)
    return {"success": True}


@router.post("/admin/users/{user_id}/cancel-subscription")
def admin_cancel_subscription(user_id: str, _=Depends(active_admin)):
    subscription = database.get_latest_subscription(user_id)
    if not subscription or subscription["status"] not in {"active", "past_due"}:
        raise HTTPException(status_code=404, detail="No active subscription was found.")
    if subscription.get("paystack_subscription_code") and subscription.get("paystack_email_token"):
        _paystack_request(
            "/subscription/disable",
            "POST",
            {"code": subscription["paystack_subscription_code"], "token": subscription["paystack_email_token"]},
        )
    database.update_subscription_status(subscription["id"], "cancelled")
    return {"success": True}


@router.get("/billing/access")
def billing_access(request: Request):
    user = None
    try:
        user = current_user(request)
    except HTTPException as error:
        if error.status_code != 401:
            raise
    plan = database.get_plan()
    payment_enabled = database.get_setting("payment_enabled", "false") == "true"
    active = bool(user and _subscription_is_active(user["id"]))
    return {
        "authenticated": bool(user),
        "payment_enabled": payment_enabled,
        "subscription_active": active,
        "can_download": bool(user and (not payment_enabled or active)),
        "amount_naira": int(plan["amount_naira"]),
        "currency": "NGN",
    }


@router.post("/billing/checkout")
def start_checkout(user=Depends(current_user)):
    if database.get_setting("payment_enabled", "false") != "true":
        raise HTTPException(status_code=409, detail="Payments are currently off. Downloads are free after you log in.")
    if _subscription_is_active(user["id"]):
        raise HTTPException(status_code=409, detail="Your subscription is already active.")
    if not config.PAYSTACK_CALLBACK_URL:
        raise HTTPException(status_code=503, detail="Paystack callback URL is not configured.")
    plan = database.get_plan()
    if not plan["paystack_plan_code"]:
        raise HTTPException(status_code=503, detail="The subscription plan is not configured yet.")
    amount_kobo = int(plan["amount_naira"]) * 100
    reference = f"docnaija_{uuid.uuid4().hex}"
    database.create_payment_attempt(reference, user["id"], plan["id"], amount_kobo)
    try:
        data = _paystack_request(
            "/transaction/initialize",
            "POST",
            {
                "email": user["email"],
                "amount": amount_kobo,
                "currency": "NGN",
                "plan": plan["paystack_plan_code"],
                "reference": reference,
                "callback_url": config.PAYSTACK_CALLBACK_URL,
                "metadata": {"user_id": user["id"], "plan_id": plan["id"]},
            },
        )
    except HTTPException:
        raise
    authorization_url = data.get("authorization_url")
    if not isinstance(authorization_url, str) or not authorization_url.startswith("https://checkout.paystack.com/"):
        raise HTTPException(status_code=502, detail="Payment provider did not return a valid checkout page.")
    return {"authorization_url": authorization_url, "reference": reference}


def _verify_payment(reference: str, user_id: str | None = None):
    attempt = database.get_payment_attempt(reference)
    if not attempt or (user_id and attempt["user_id"] != user_id):
        raise HTTPException(status_code=404, detail="Payment reference not found.")
    if attempt["status"] == "success":
        return {"success": True, "already_processed": True}
    data = _paystack_request(f"/transaction/verify/{reference}")
    if (
        data.get("status") != "success"
        or data.get("reference") != reference
        or int(data.get("amount") or 0) != int(attempt["amount_kobo"])
        or data.get("currency") != attempt["currency"]
    ):
        raise HTTPException(status_code=402, detail="Payment could not be verified.")
    customer_email = (data.get("customer") or {}).get("email", "").strip().lower()
    payment_user = database.get_user_by_id(attempt["user_id"])
    if not payment_user or customer_email != payment_user["email"]:
        raise HTTPException(status_code=402, detail="Payment identity did not match the account.")
    period_end = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()
    database.fulfill_payment(reference, period_end)
    return {"success": True}


@router.post("/billing/verify")
def verify_checkout(payload: dict, user=Depends(current_user)):
    reference = payload.get("reference")
    if not isinstance(reference, str) or len(reference) > 120:
        raise HTTPException(status_code=400, detail="A valid payment reference is required.")
    return _verify_payment(reference, user["id"])


@router.post("/billing/webhook")
async def paystack_webhook(request: Request):
    body = await request.body()
    signature = request.headers.get("x-paystack-signature", "")
    expected = hmac.new(config.PAYSTACK_SECRET_KEY.encode(), body, hashlib.sha512).hexdigest() if config.PAYSTACK_SECRET_KEY else ""
    if not expected or not hmac.compare_digest(expected, signature):
        raise HTTPException(status_code=401, detail="Invalid webhook signature.")
    try:
        event = json.loads(body)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=400, detail="Invalid webhook payload.") from error
    event_name = event.get("event")
    data = event.get("data") or {}
    reference = data.get("reference")
    event_id = f"{event_name}:{reference or data.get('subscription_code') or ''}"
    if not event_name:
        return {"received": True}

    if event_name == "charge.success" and reference:
        try:
            _verify_payment(reference)
        except HTTPException:
            logger.warning("Ignoring unverified Paystack charge event")
    elif event_name == "subscription.create":
        customer_email = ((data.get("customer") or {}).get("email") or "").strip().lower()
        customer = database.get_user(customer_email) if customer_email else None
        if customer:
            subscription = database.get_latest_subscription(customer["id"])
            if subscription and subscription["status"] == "active":
                database.attach_subscription_provider(
                    subscription["id"], data.get("subscription_code"), data.get("email_token")
                )
    elif event_name in {"subscription.disable", "invoice.payment_failed"}:
        code = data.get("subscription_code")
        subscription = database.find_subscription_by_provider_code(code) if code else None
        if subscription:
            database.update_subscription_status(
                subscription["id"], "cancelled" if event_name == "subscription.disable" else "past_due"
            )
    database.record_payment_event(event_id)
    return {"received": True}
