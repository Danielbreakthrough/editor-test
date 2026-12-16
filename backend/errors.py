"""errors.py — one exception type for every expected failure."""


class ApiError(Exception):
    """An expected, user-facing failure with an HTTP status and a safe message."""

    def __init__(self, status_code: int, message: str, *, headers: dict | None = None):
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.headers = headers or {}


_UNREADABLE_MARKERS = (
    "cannot open broken document", "no objects found", "password", "encrypted",
    "pdfreaderror", "pdfstreamerror", "emptyfileerror", "filedataerror", "cannot identify image",
)


def describe_unexpected(exc: Exception) -> tuple[int, str]:
    """Map an unexpected exception to (status, safe message). Details stay in the logs."""
    import subprocess

    if isinstance(exc, subprocess.TimeoutExpired) or "timed out" in str(exc).lower():
        return 504, "That took too long to process. Try a smaller file."
    if isinstance(exc, subprocess.CalledProcessError):
        return 422, "That file couldn't be processed. It may be damaged or in an unsupported format."

    haystack = f"{type(exc).__name__} {exc}".lower()
    if any(marker in haystack for marker in _UNREADABLE_MARKERS):
        return 422, "That file couldn't be read. It may be corrupted or password-protected."

    return 500, "Something went wrong on our side. Please try again."
