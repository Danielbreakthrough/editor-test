import threading
import time
from collections import defaultdict, deque

from fastapi import Request, HTTPException
import config

_requests = defaultdict(deque)
_auth_requests = defaultdict(deque)
_lock = threading.Lock()


def limit_editor(request: Request):
    client_ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    with _lock:
        bucket = _requests[client_ip]
        while bucket and now - bucket[0] >= 60:
            bucket.popleft()
        if len(bucket) >= config.EDITOR_RATE_LIMIT_PER_MINUTE:
            raise HTTPException(status_code=429, detail="Too many editor requests. Please wait a moment and try again.")
        bucket.append(now)


def limit_auth(request: Request):
    client_ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    with _lock:
        bucket = _auth_requests[client_ip]
        while bucket and now - bucket[0] >= 60:
            bucket.popleft()
        if len(bucket) >= config.AUTH_RATE_LIMIT_PER_MINUTE:
            raise HTTPException(status_code=429, detail="Too many sign-in attempts. Please wait a moment and try again.")
        bucket.append(now)
