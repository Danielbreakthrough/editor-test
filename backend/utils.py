"""
utils.py
Framework-independent helpers: safe uploads, filename hygiene, page-range
parsing, rate limiting and temp-file housekeeping. Nothing in here imports
FastAPI, so it can be unit-tested on its own.
"""

from __future__ import annotations

import logging
import os
import re
import threading
import time
import unicodedata
import uuid
import zipfile
from collections import defaultdict, deque

import config
from errors import ApiError

logger = logging.getLogger(__name__)

_UNSAFE_CHARS = re.compile(r"[^A-Za-z0-9._-]+")
_CHUNK = 1024 * 1024

# ---------------------------------------------------------------------------
# File-type groups used by the routers
# ---------------------------------------------------------------------------
PDF_EXT = {".pdf"}
OFFICE_EXT = {".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".odt", ".ods", ".odp", ".rtf", ".txt", ".csv"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif"}
MERGE_IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp"}
VIDEO_EXT = {".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v"}
HTML_EXT = {".html", ".htm"}
EPUB_EXT = {".epub"}


# ---------------------------------------------------------------------------
# Filenames
# ---------------------------------------------------------------------------
def safe_stem(filename: str | None, default: str = "document", max_len: int = 80) -> str:
    """Return a filesystem- and header-safe base name (no extension, no path)."""
    name = os.path.basename((filename or "").replace("\\", "/"))
    stem = os.path.splitext(name)[0]
    stem = unicodedata.normalize("NFKD", stem).encode("ascii", "ignore").decode("ascii")
    stem = _UNSAFE_CHARS.sub("_", stem).strip("._-")
    return stem[:max_len] or default


def file_extension(filename: str | None) -> str:
    return os.path.splitext(os.path.basename(filename or ""))[1].lower()


def download_name(original_filename: str | None, suffix: str, default: str = "document") -> str:
    """'report final.docx' + '.pdf' -> 'report_final.pdf'. `suffix` may include '_tag'."""
    return f"{safe_stem(original_filename, default)}{suffix}"


# ---------------------------------------------------------------------------
# Housekeeping
# ---------------------------------------------------------------------------
def remove_quietly(*paths: str | None) -> None:
    for path in paths:
        if not path:
            continue
        try:
            if os.path.isfile(path):
                os.remove(path)
        except OSError:
            logger.debug("Could not remove %s", path, exc_info=True)


class Scratch:
    """Context manager that deletes the temporary input files it was handed."""

    def __init__(self) -> None:
        self.paths: list[str] = []

    def add(self, path: str) -> str:
        self.paths.append(path)
        return path

    def __enter__(self) -> "Scratch":
        return self

    def __exit__(self, *exc) -> bool:
        remove_quietly(*self.paths)
        return False


def purge_old_files(directories: list[str], max_age_seconds: float) -> int:
    """Delete regular files older than `max_age_seconds`. Returns how many were removed."""
    cutoff = time.time() - max_age_seconds
    removed = 0
    for directory in directories:
        try:
            entries = list(os.scandir(directory))
        except FileNotFoundError:
            continue
        for entry in entries:
            try:
                if entry.is_file(follow_symlinks=False) and entry.stat().st_mtime < cutoff:
                    os.remove(entry.path)
                    removed += 1
            except OSError:
                continue
    return removed


def start_janitor(interval_seconds: int = 600) -> threading.Thread:
    """Background thread that sweeps stale uploads/outputs so the disk never fills."""

    def loop() -> None:
        while True:
            time.sleep(interval_seconds)
            try:
                removed = purge_old_files(
                    [config.UPLOAD_DIR, config.OUTPUT_DIR],
                    config.FILE_TTL_MINUTES * 60,
                )
                import edit_sessions
                sessions = edit_sessions.purge_idle()
                if removed or sessions:
                    logger.info("Janitor removed %d stale file(s), %d idle editing session(s)", removed, sessions)
            except Exception:  # never let the janitor die
                logger.exception("Janitor sweep failed")

    thread = threading.Thread(target=loop, name="file-janitor", daemon=True)
    thread.start()
    return thread


# ---------------------------------------------------------------------------
# Uploads
# ---------------------------------------------------------------------------
def save_upload(
    upload,
    *,
    allowed_ext: set[str] | None = None,
    max_mb: int | None = None,
    check_pdf_header: bool = True,
) -> str:
    """
    Stream an UploadFile to disk under a random name and return the path.

    - the original filename is never used on disk (no path traversal);
    - the extension must be in `allowed_ext` when given;
    - the size is capped while streaming, not after the fact;
    - `.pdf` uploads must actually start with a PDF header.
    """
    original = upload.filename or ""
    if not original:
        raise ApiError(400, "One of the uploaded files has no name.")

    ext = file_extension(original)
    if allowed_ext is not None and ext not in allowed_ext:
        allowed = ", ".join(sorted(allowed_ext))
        raise ApiError(415, f"“{original}” isn't a supported file type. Allowed: {allowed}.")

    limit = int((max_mb or config.MAX_UPLOAD_MB) * 1024 * 1024)
    path = os.path.join(config.UPLOAD_DIR, f"{uuid.uuid4().hex}{ext}")
    written = 0

    try:
        with open(path, "wb") as out:
            while True:
                chunk = upload.file.read(_CHUNK)
                if not chunk:
                    break
                if written == 0 and check_pdf_header and ext == ".pdf" and b"%PDF-" not in chunk[:1024]:
                    raise ApiError(400, f"“{original}” doesn't look like a valid PDF.")
                written += len(chunk)
                if written > limit:
                    raise ApiError(413, f"“{original}” is larger than the {limit // (1024 * 1024)} MB limit.")
                out.write(chunk)
    except BaseException:
        remove_quietly(path)
        raise

    if written == 0:
        remove_quietly(path)
        raise ApiError(400, f"“{original}” is empty.")
    return path


def require_files(files, *, minimum: int = 1, label: str = "file") -> list:
    files = [f for f in (files or []) if getattr(f, "filename", "")]
    if len(files) < minimum:
        plural = "" if minimum == 1 else "s"
        raise ApiError(400, f"Upload at least {minimum} {label}{plural}.")
    if len(files) > config.MAX_FILES_PER_REQUEST:
        raise ApiError(400, f"You can upload at most {config.MAX_FILES_PER_REQUEST} files at once.")
    return files


def zip_files(paths: list[str], zip_path: str) -> str:
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in paths:
            if not os.path.isfile(path):
                raise FileNotFoundError(f"Generated file not found: {path}")
            archive.write(path, os.path.basename(path))
    return zip_path


# ---------------------------------------------------------------------------
# Page ranges
# ---------------------------------------------------------------------------
def parse_page_ranges(spec: str, total_pages: int | None = None) -> list[tuple[int, int]]:
    """
    Parse "1-3, 5, 8-" into 1-indexed inclusive (start, end) tuples.

    Raises ValueError with a human-readable message on bad input. When
    `total_pages` is known, ranges past the end are rejected and an open range
    ("8-") runs to the last page.
    """
    ranges: list[tuple[int, int]] = []
    for raw in (spec or "").split(","):
        part = raw.strip()
        if not part:
            continue

        if "-" in part:
            pieces = [p.strip() for p in part.split("-")]
            if len(pieces) != 2 or not pieces[0].isdigit():
                raise ValueError(f"“{part}” isn't a valid page range.")
            start = int(pieces[0])
            if pieces[1] == "":
                if total_pages is None:
                    raise ValueError(f"“{part}” needs an end page.")
                end = total_pages
            elif pieces[1].isdigit():
                end = int(pieces[1])
            else:
                raise ValueError(f"“{part}” isn't a valid page range.")
        elif part.isdigit():
            start = end = int(part)
        else:
            raise ValueError(f"“{part}” isn't a valid page number.")

        if start < 1 or end < 1:
            raise ValueError(f"Page numbers start at 1 (got “{part}”).")
        if end < start:
            raise ValueError(f"“{part}” ends before it starts.")
        if total_pages is not None and end > total_pages:
            raise ValueError(f"“{part}” goes past the last page ({total_pages}).")
        ranges.append((start, end))

    if not ranges:
        raise ValueError("Enter at least one page or page range.")
    return ranges


# ---------------------------------------------------------------------------
# Rate limiting (in-memory sliding window; fine for a single instance)
# ---------------------------------------------------------------------------
class RateLimiter:
    def __init__(self, limit: int, window_seconds: float = 60.0):
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and now - hits[0] > self.window:
                hits.popleft()
            if len(hits) >= self.limit:
                retry = max(1, int(self.window - (now - hits[0])))
                raise ApiError(
                    429,
                    "Too many requests. Please wait a moment and try again.",
                    headers={"Retry-After": str(retry)},
                )
            hits.append(now)
            # Opportunistic cleanup so the dict can't grow without bound.
            if len(self._hits) > 5000:
                for stale in [k for k, v in self._hits.items() if not v or now - v[-1] > self.window]:
                    self._hits.pop(stale, None)
