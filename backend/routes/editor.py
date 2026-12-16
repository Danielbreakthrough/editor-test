"""
PDF editor routes.

Flow: upload once → get a session id → analyse pages and apply batches of
operations against any version → download whichever version you like. Every
change creates a new version on disk, so undo/redo never needs the server to
"reverse" anything: the client just asks for an earlier version.
"""

import logging
import os

from fastapi import APIRouter, Depends, File, Query, UploadFile
from fastapi.responses import FileResponse

import config
import edit_sessions
import pdf_editor
from deps import limit_editor
from errors import ApiError
from utils import PDF_EXT, download_name, remove_quietly, save_upload

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/editor", tags=["editor"], dependencies=[Depends(limit_editor)])


def _parse_clip(clip: str | None):
    if not clip:
        return None
    try:
        values = tuple(float(v) for v in clip.split(","))
    except ValueError:
        raise ApiError(400, "clip must be x0,y0,x1,y1.")
    if len(values) != 4:
        raise ApiError(400, "clip must be x0,y0,x1,y1.")
    return (min(values[0], values[2]), min(values[1], values[3]), max(values[0], values[2]), max(values[1], values[3]))


@router.post("/sessions")
def create_session(file: UploadFile = File(...)):
    upload = save_upload(file, allowed_ext=PDF_EXT)
    try:
        doc = pdf_editor.open_document(upload)
        try:
            if doc.page_count > config.MAX_EDITOR_PAGES:
                raise ApiError(413, f"This editor handles up to {config.MAX_EDITOR_PAGES} pages at a time.")
            info = pdf_editor.describe_document(doc)
        finally:
            doc.close()
        session_id = edit_sessions.create(upload, file.filename)
    except BaseException:
        remove_quietly(upload)
        raise
    return {"session_id": session_id, "version": 0, "filename": file.filename, **info}


@router.get("/sessions/{session_id}/pages/{page}/analysis")
def analyse_page(session_id: str, page: int, version: int = Query(0, ge=0), clip: str | None = None):
    path = edit_sessions.version_path(session_id, version)
    doc = pdf_editor.open_document(path)
    try:
        if not 0 <= page < doc.page_count:
            raise ApiError(404, "That page doesn't exist.")
        return pdf_editor.analyze_page(doc, page, _parse_clip(clip))
    finally:
        doc.close()


@router.get("/sessions/{session_id}/file")
def download_version(session_id: str, version: int = Query(0, ge=0)):
    path = edit_sessions.version_path(session_id, version)
    name = download_name(edit_sessions.original_name(session_id), "-edited.pdf" if version else ".pdf")
    return FileResponse(path, media_type="application/pdf", filename=name)


@router.post("/sessions/{session_id}/ops")
def apply_operations(session_id: str, payload: dict):
    ops = payload.get("ops")
    base_version = payload.get("base_version")
    if not isinstance(base_version, int):
        raise ApiError(400, "base_version is required.")

    with edit_sessions.lock_for(session_id):
        base_path = edit_sessions.version_path(session_id, base_version)
        doc = pdf_editor.open_document(base_path)
        try:
            results = pdf_editor.apply_ops(doc, ops)
            version, new_path = edit_sessions.new_version_path(session_id)
            doc.save(new_path, garbage=3, deflate=True)
            info = pdf_editor.describe_document(doc)
        finally:
            doc.close()
        edit_sessions.prune(session_id, keep_from=base_version)

    return {"version": version, "results": results, **info}


@router.delete("/sessions/{session_id}")
def close_session(session_id: str):
    edit_sessions.delete(session_id)
    return {"success": True}
