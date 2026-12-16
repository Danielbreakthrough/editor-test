"""
edit_sessions.py
On-disk editing sessions for the PDF editor.

A session is a folder holding `v0.pdf` (the upload) and one file per edit
(`v1.pdf`, `v2.pdf`, …). Nothing is ever overwritten, so undo/redo is just "show
version N" and the client keeps the history stack. The session id is an
unguessable random token; it is the only credential.

Framework-free on purpose: no FastAPI, no PyMuPDF.
"""

from __future__ import annotations

import os
import re
import shutil
import threading
import time
import uuid

import config
from errors import ApiError

_ID_RE = re.compile(r"^[0-9a-f]{32}$")
_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def _root(session_id: str) -> str:
    if not _ID_RE.match(session_id or ""):
        raise ApiError(404, "That editing session doesn't exist or has expired.")
    return os.path.join(config.SESSION_DIR, session_id)


def lock_for(session_id: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(session_id, threading.Lock())


def create(source_pdf_path: str, original_name: str | None = None) -> str:
    session_id = uuid.uuid4().hex
    root = os.path.join(config.SESSION_DIR, session_id)
    os.makedirs(root)
    shutil.move(source_pdf_path, os.path.join(root, "v0.pdf"))
    with open(os.path.join(root, "name.txt"), "w", encoding="utf-8") as handle:
        handle.write((original_name or "document.pdf")[:200])
    return session_id


def exists(session_id: str) -> bool:
    try:
        return os.path.isdir(_root(session_id))
    except ApiError:
        return False


def original_name(session_id: str) -> str:
    try:
        with open(os.path.join(_root(session_id), "name.txt"), encoding="utf-8") as handle:
            return handle.read().strip() or "document.pdf"
    except OSError:
        return "document.pdf"


def version_path(session_id: str, version: int) -> str:
    root = _root(session_id)
    if not isinstance(version, int) or version < 0:
        raise ApiError(400, "Invalid version.")
    path = os.path.join(root, f"v{version}.pdf")
    if not os.path.isfile(path):
        raise ApiError(404, "That version of the document doesn't exist (any more).")
    touch(session_id)
    return path


def latest_version(session_id: str) -> int:
    root = _root(session_id)
    found = [int(m.group(1)) for n in os.listdir(root) if (m := re.fullmatch(r"v(\d+)\.pdf", n))]
    if not found:
        raise ApiError(404, "That editing session doesn't exist or has expired.")
    return max(found)


def new_version_path(session_id: str) -> tuple[int, str]:
    """Reserve the next version number. Caller must hold lock_for(session_id)."""
    version = latest_version(session_id) + 1
    return version, os.path.join(_root(session_id), f"v{version}.pdf")


def prune(session_id: str, keep_from: int | None = None) -> None:
    """Drop the oldest versions beyond the undo limit (never v0)."""
    root = _root(session_id)
    versions = sorted(int(m.group(1)) for n in os.listdir(root) if (m := re.fullmatch(r"v(\d+)\.pdf", n)))
    extra = len(versions) - config.MAX_EDITOR_VERSIONS
    for version in versions[1:]:
        if extra <= 0:
            break
        if keep_from is not None and version >= keep_from:
            break
        try:
            os.remove(os.path.join(root, f"v{version}.pdf"))
        except OSError:
            pass
        extra -= 1


def touch(session_id: str) -> None:
    try:
        os.utime(_root(session_id), None)
    except OSError:
        pass


def delete(session_id: str) -> None:
    shutil.rmtree(_root(session_id), ignore_errors=True)
    with _locks_guard:
        _locks.pop(session_id, None)


def purge_idle(max_idle_seconds: float | None = None) -> int:
    """Remove sessions idle for longer than the TTL. Returns how many were removed."""
    limit = max_idle_seconds if max_idle_seconds is not None else config.SESSION_TTL_MINUTES * 60
    cutoff = time.time() - limit
    removed = 0
    try:
        entries = list(os.scandir(config.SESSION_DIR))
    except FileNotFoundError:
        return 0
    for entry in entries:
        try:
            if entry.is_dir(follow_symlinks=False) and entry.stat().st_mtime < cutoff:
                shutil.rmtree(entry.path, ignore_errors=True)
                removed += 1
        except OSError:
            continue
    return removed
