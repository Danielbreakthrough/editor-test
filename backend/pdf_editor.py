"""
pdf_editor.py
A geometry-driven PDF editing engine built on PyMuPDF.

How it works (the same ideas real editors use — a PDF has no "table" or
"paragraph" objects, only positioned glyphs, vector rules and images):

* ANALYSIS  Text is read as spans → lines → blocks. Tables are found from the
            ruling lines (and, for borderless tables, from text alignment), then
            turned into a row/column grid.

* TEXT      To change text we remove ONLY the glyphs in the target (a redaction
            that leaves table borders, fills and images alone), then set the new
            text at the same baseline in the original font when it is embedded and
            complete, otherwise a matching substitute. Text is wrapped / shrunk to
            fit its cell or box. Neighbouring text that the redaction clipped is
            put back.

* TABLES    Inserting / deleting a row or column re-composes the page: the page's
            own content is replayed several times under clip paths and offsets
            (above the row, the cloned reference row, everything below shifted…).
            Nothing is rasterised — fonts, rules, fills and images stay exact — and
            the cloned row's text is wiped so it arrives as an empty, styled row.

Every function works on an open `pymupdf.Document` and raises ApiError for
problems the user can fix. Coordinates are PDF points, origin top-left.
"""

from __future__ import annotations

import base64
import hashlib
import io
import logging
import math
import os
import re

try:  # PyMuPDF >= 1.24.3 exposes `pymupdf`; older releases only `fitz`.
    import pymupdf as fitz
except ImportError:  # pragma: no cover
    import fitz

import pdf_layout as L
from errors import ApiError

logger = logging.getLogger(__name__)

# --- Redaction constants (fall back to the documented integer values) -----------
IMG_NONE = getattr(fitz, "PDF_REDACT_IMAGE_NONE", 0)
IMG_REMOVE = getattr(fitz, "PDF_REDACT_IMAGE_REMOVE", 1)
IMG_PIXELS = getattr(fitz, "PDF_REDACT_IMAGE_PIXELS", 2)
LINE_NONE = getattr(fitz, "PDF_REDACT_LINE_ART_NONE", 0)
LINE_COVERED = getattr(fitz, "PDF_REDACT_LINE_ART_REMOVE_IF_COVERED", 1)

MAX_OPS_PER_BATCH = 200
MAX_TEXT_LENGTH = 5000
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_PAGE_CONTENT_BYTES = 8 * 1024 * 1024   # refuse structural edits that would bloat a page past this
PAGE_MARGIN = 4.0

_UNICODE_FONT_FILES = {
    (False, False): ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans.ttf",
                     "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"],
    (True, False): ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
                    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"],
    (False, True): ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf", "/usr/share/fonts/dejavu/DejaVuSans-Oblique.ttf",
                    "/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf"],
    (True, True): ["/usr/share/fonts/truetype/dejavu/DejaVuSans-BoldOblique.ttf", "/usr/share/fonts/dejavu/DejaVuSans-BoldOblique.ttf",
                   "/usr/share/fonts/truetype/liberation/LiberationSans-BoldItalic.ttf"],
}
_BASE14 = {
    ("sans", False, False): "helv", ("sans", True, False): "hebo", ("sans", False, True): "heit", ("sans", True, True): "hebi",
    ("serif", False, False): "tiro", ("serif", True, False): "tibo", ("serif", False, True): "tiit", ("serif", True, True): "tibi",
    ("mono", False, False): "cour", ("mono", True, False): "cobo", ("mono", False, True): "coit", ("mono", True, True): "cobi",
}
_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


# =====================================================================================
# Small utilities
# =====================================================================================
def _fail(message: str, status: int = 400) -> ApiError:
    return ApiError(status, message)


def _num(value, name: str, lo: float = -1e6, hi: float = 1e6) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise _fail(f"“{name}” must be a number.")
    if not math.isfinite(number) or not lo <= number <= hi:
        raise _fail(f"“{name}” is out of range.")
    return number


def _rect(value, name: str = "rect") -> L.Rect:
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        raise _fail(f"“{name}” must be four numbers [x0, y0, x1, y1].")
    x0, y0, x1, y1 = (_num(v, name) for v in value)
    return (min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))


def _clean_text(text) -> str:
    if not isinstance(text, str):
        raise _fail("Text must be a string.")
    if len(text) > MAX_TEXT_LENGTH:
        raise _fail(f"Text is too long (limit {MAX_TEXT_LENGTH} characters).")
    return _CONTROL_CHARS.sub("", text.replace("\t", "    ").replace("\r\n", "\n").replace("\r", "\n"))


def _page_for(doc, number, *, upright: bool = True):
    if not isinstance(number, int) or not 0 <= number < doc.page_count:
        raise _fail("That page doesn't exist.")
    page = doc[number]
    if upright and page.rotation != 0:
        raise _fail("This page is rotated. Rotate it upright first, then edit.", 422)
    return page


def _hex(color: int) -> str:
    return L.rgb_int_to_hex(color)


# =====================================================================================
# Fonts
# =====================================================================================
class FontChoice:
    def __init__(self, name, font, *, buffer=None, path=None, substituted=False):
        self.name, self.font, self.buffer, self.path, self.substituted = name, font, buffer, path, substituted

    def register(self, page) -> None:
        if self.buffer is not None:
            page.insert_font(fontname=self.name, fontbuffer=self.buffer)
        elif self.path:
            page.insert_font(fontname=self.name, fontfile=self.path)

    def width(self, text: str, size: float) -> float:
        try:
            return float(self.font.text_length(text, fontsize=size))
        except Exception:
            return len(text) * size * 0.5


class Fonts:
    """Chooses the best font for a piece of text on a given document."""

    def __init__(self, doc):
        self.doc = doc
        self._cache: dict = {}

    @staticmethod
    def _traits(font_name: str, flags: int) -> tuple[str, bool, bool]:
        lower = (font_name or "").lower()
        mono = bool(flags & 8) or any(k in lower for k in ("courier", "mono", "consolas"))
        serif = bool(flags & 4) or any(k in lower for k in ("times", "serif", "georgia", "garamond", "cambria"))
        family = "mono" if mono else "serif" if serif and "sans" not in lower else "sans"
        bold = bool(flags & 16) or "bold" in lower or "black" in lower
        italic = bool(flags & 2) or "italic" in lower or "oblique" in lower
        return family, bold, italic

    def choose(self, page, font_name: str, flags: int, text: str, bold=None, italic=None) -> FontChoice:
        family, orig_bold, orig_italic = self._traits(font_name, flags)
        want_bold = orig_bold if bold is None else bool(bold)
        want_italic = orig_italic if italic is None else bool(italic)
        restyled = (want_bold != orig_bold) or (want_italic != orig_italic)

        if not restyled:
            original = self._original(page, font_name, text)
            if original:
                return original

        if any(ord(ch) > 255 for ch in text):
            unicode_font = self._unicode(want_bold, want_italic)
            if unicode_font:
                return unicode_font

        name = _BASE14[(family, want_bold, want_italic)]
        key = ("base14", name)
        if key not in self._cache:
            self._cache[key] = FontChoice(name, fitz.Font(name), substituted=True)
        return self._cache[key]

    def _original(self, page, font_name: str, text: str):
        key = ("orig", font_name)
        if key not in self._cache:
            self._cache[key] = self._load_original(page, font_name)
        loaded = self._cache[key]
        if not loaded:
            return None
        font = loaded.font
        try:
            if all(font.has_glyph(ord(ch)) for ch in set(text) if not ch.isspace()):
                return loaded
        except Exception:
            pass
        return None

    def _load_original(self, page, font_name: str):
        try:
            for entry in page.get_fonts(full=True):
                xref, ext, _type, basefont = entry[0], entry[1], entry[2], entry[3]
                if basefont.split("+")[-1] != font_name or ext not in ("ttf", "otf"):
                    continue
                _name, _ext, _t, content = self.doc.extract_font(xref)
                if not content:
                    continue
                digest = hashlib.sha1(content[:2048]).hexdigest()[:8]
                return FontChoice(f"orig_{digest}", fitz.Font(fontbuffer=content), buffer=content)
        except Exception:
            logger.debug("Could not reuse embedded font %s", font_name, exc_info=True)
        return None

    def _unicode(self, bold: bool, italic: bool):
        key = ("uni", bold, italic)
        if key not in self._cache:
            choice = None
            for path in _UNICODE_FONT_FILES[(bold, italic)] + _UNICODE_FONT_FILES[(False, False)]:
                if os.path.isfile(path):
                    choice = FontChoice(f"uni_{int(bold)}{int(italic)}", fitz.Font(fontfile=path), path=path, substituted=True)
                    break
            self._cache[key] = choice
        return self._cache[key]


# =====================================================================================
# Reading the page
# =====================================================================================
def _page_dict(page) -> dict:
    flags = fitz.TEXTFLAGS_DICT & ~getattr(fitz, "TEXT_PRESERVE_IMAGES", 0)
    return page.get_text("dict", flags=flags)


def _all_spans(page_dict: dict) -> list[dict]:
    spans = []
    for block in page_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            for span in line.get("spans", []):
                if span.get("text", "").strip():
                    spans.append(span)
    return spans


def _span_selected(span: dict, rect: L.Rect) -> bool:
    cx, cy = L.rect_center(tuple(span["bbox"]))
    if L.rect_contains_point(rect, cx, cy):
        return True
    sb = tuple(span["bbox"])
    inter_w = min(sb[2], rect[2]) - max(sb[0], rect[0])
    inter_h = min(sb[3], rect[3]) - max(sb[1], rect[1])
    area = max(1e-6, (sb[2] - sb[0]) * (sb[3] - sb[1]))
    return inter_w > 0 and inter_h > 0 and (inter_w * inter_h) / area >= 0.5


def _bold_italic(span: dict) -> tuple[bool, bool]:
    _, b, i = Fonts._traits(span.get("font", ""), span.get("flags", 0))
    return b, i


def analyze_page(doc, number: int, table_clip: L.Rect | None = None) -> dict:
    page = doc[number]
    data = _page_dict(page)
    blocks = []
    for block in data.get("blocks", []):
        if block.get("type") != 0:
            continue
        lines = []
        for line in block.get("lines", []):
            spans = [s for s in line.get("spans", []) if s.get("text", "").strip()]
            if not spans:
                continue
            main = max(spans, key=lambda s: len(s["text"].strip()))
            bold, italic = _bold_italic(main)
            lines.append({
                "bbox": [round(v, 2) for v in line["bbox"]],
                "text": "".join(s["text"] for s in line["spans"]).rstrip(),
                "size": round(main["size"], 2),
                "font": main["font"],
                "color": _hex(main["color"]),
                "bold": bold,
                "italic": italic,
                "spans": len(spans),
            })
        if lines:
            blocks.append({"bbox": [round(v, 2) for v in block["bbox"]], "lines": lines})

    return {
        "page": number,
        "width": round(page.rect.width, 2),
        "height": round(page.rect.height, 2),
        "rotation": page.rotation,
        "editable": page.rotation == 0,
        "blocks": blocks,
        "tables": find_tables(page, table_clip),
    }


def find_tables(page, clip: L.Rect | None = None) -> list[dict]:
    """Detect tables from ruling lines; fall back to text alignment for borderless ones."""
    if not hasattr(page, "find_tables"):
        return []
    fitz_clip = fitz.Rect(*clip) if clip else None

    for strategy in ("lines", "text"):
        try:
            finder = page.find_tables(clip=fitz_clip, strategy=strategy) if fitz_clip else page.find_tables(strategy=strategy)
        except Exception:
            logger.debug("find_tables(%s) failed", strategy, exc_info=True)
            continue

        found = []
        for table in finder.tables:
            payload = _table_payload(table, borderless=strategy == "text")
            if not payload:
                continue
            if strategy == "text" and not clip:
                # Without the user pointing at a table, only trust clear, dense grids.
                filled = sum(1 for c in payload["cells"] if c["text"].strip())
                if len(payload["rows"]) < 3 or len(payload["cols"]) < 2 or filled / max(1, len(payload["cells"])) < 0.5:
                    continue
            found.append(payload)
        if found:
            return found
    return []


def _table_payload(table, borderless: bool) -> dict | None:
    try:
        extracted = table.extract()
    except Exception:
        extracted = []

    cells = []
    for r_index, row in enumerate(table.rows):
        for c_index, cell in enumerate(row.cells):
            if cell is None:
                continue
            text = ""
            try:
                text = (extracted[r_index][c_index] or "")
            except (IndexError, TypeError):
                pass
            cells.append((tuple(cell), text))
    if len(cells) < 2:
        return None

    col_edges, row_edges = L.grid_from_cells([c for c, _ in cells])
    if len(col_edges) < 3 or len(row_edges) < 3:
        return None

    payload_cells = []
    for bbox, text in cells:
        r, c, rowspan, colspan = L.cell_position(bbox, col_edges, row_edges)
        payload_cells.append({
            "r": r, "c": c, "rowspan": rowspan, "colspan": colspan,
            "bbox": [round(v, 2) for v in bbox], "text": text.replace("\n", " ").strip(),
        })

    return {
        "bbox": [round(v, 2) for v in table.bbox],
        "rows": [[round(row_edges[i], 2), round(row_edges[i + 1], 2)] for i in range(len(row_edges) - 1)],
        "cols": [[round(col_edges[i], 2), round(col_edges[i + 1], 2)] for i in range(len(col_edges) - 1)],
        "cells": payload_cells,
        "borderless": borderless,
    }


# =====================================================================================
# Redaction helpers
# =====================================================================================
def _apply_redactions(page, *, images=IMG_NONE, graphics=LINE_NONE) -> None:
    try:
        page.apply_redactions(images=images, graphics=graphics)
    except TypeError:  # older PyMuPDF without the `graphics` argument
        page.apply_redactions(images=images)


def _strip_text(page, rect: L.Rect) -> None:
    """Remove the glyphs inside `rect` only. Rules, fills and images are untouched."""
    page.add_redact_annot(fitz.Rect(*rect), fill=False)
    _apply_redactions(page)


def _span_snapshot(span: dict) -> dict:
    return {
        "text": span["text"], "origin": tuple(span["origin"]), "size": span["size"],
        "font": span["font"], "flags": span["flags"], "color": span["color"], "bbox": tuple(span["bbox"]),
    }


def _baseline_bands(spans: list[dict]) -> list[L.Rect]:
    """
    One thin strip per text line, centred on the baseline.

    Glyph boxes span the whole line height, so redacting a full bounding box
    also clips the line above and below when leading is tight. A strip around
    the baseline still intersects every glyph of the line (all boxes contain the
    baseline) but leaves neighbouring lines alone.
    """
    rows: dict[int, list[dict]] = {}
    for span in spans:
        rows.setdefault(round(span["origin"][1]), []).append(span)
    bands = []
    for group in rows.values():
        size = max(s["size"] for s in group)
        y = sum(s["origin"][1] for s in group) / len(group)
        x0 = min(s["bbox"][0] for s in group) + 0.3
        x1 = max(s["bbox"][2] for s in group) - 0.3
        bands.append((x0, y - 0.3 * size, max(x1, x0 + 0.5), y + 0.03 * size))
    return bands


def _redact_selection(page, spans_all: list[dict], selected: list[dict], extra: L.Rect | None = None) -> list[dict]:
    """Strip the selected spans and return snapshots of bystanders the redaction also hit."""
    bands = _baseline_bands(selected)
    if not bands:
        return []

    chosen = {id(s) for s in selected}
    bystanders = [
        _span_snapshot(s) for s in spans_all
        if id(s) not in chosen and any(L.rect_intersects(tuple(s["bbox"]), band) for band in bands)
    ]
    for band in bands:
        page.add_redact_annot(fitz.Rect(*band), fill=False)
    _apply_redactions(page)   # one pass: text only; rules, fills and images are kept
    return bystanders


def _restore_bystanders(page, fonts: Fonts, bystanders: list[dict]) -> None:
    for span in bystanders:
        choice = fonts.choose(page, span["font"], span["flags"], span["text"])
        choice.register(page)
        page.insert_text(
            fitz.Point(*span["origin"]), span["text"], fontname=choice.name,
            fontsize=span["size"], color=L.color_to_rgb_floats(span["color"]),
        )


# =====================================================================================
# Text operations
# =====================================================================================
def _style_defaults(spans_all: list[dict], box: L.Rect) -> dict:
    """Style for text in an empty cell: borrow from the nearest text in the same column."""
    if not spans_all:
        return {"font": "Helvetica", "flags": 0, "size": 10.0, "color": 0, "origin_y": None, "align": "left"}
    cy = (box[1] + box[3]) / 2
    overlapping = []
    for s in spans_all:
        sb = tuple(s["bbox"])
        overlap = min(sb[2], box[2]) - max(sb[0], box[0])
        if overlap > 0.3 * min(sb[2] - sb[0], box[2] - box[0]):
            overlapping.append(s)
    pool = overlapping or spans_all
    near = min(pool, key=lambda s: abs((s["bbox"][1] + s["bbox"][3]) / 2 - cy))
    return {
        "font": near["font"], "flags": near["flags"], "size": near["size"], "color": near["color"],
        "origin_y": None, "align": L.guess_alignment(tuple(near["bbox"]), box) if overlapping else "left",
    }


def replace_text(doc, op: dict) -> dict:
    page = _page_for(doc, op.get("page"))
    rect = _rect(op.get("rect"))
    kind = op.get("kind", "line")
    if kind not in ("line", "cell", "block", "free"):
        raise _fail("Unknown edit kind.")
    text = _clean_text(op.get("text", ""))
    style = op.get("style") or {}
    bounds = tuple(page.rect)
    rect = L.clamp_rect(rect, bounds)

    data = _page_dict(page)
    spans_all = _all_spans(data)
    selected = [s for s in spans_all if _span_selected(s, rect)]
    selected.sort(key=lambda s: (round(s["origin"][1]), s["origin"][0]))

    if selected:
        main = max(selected, key=lambda s: len(s["text"].strip()))
        base = {"font": main["font"], "flags": main["flags"], "size": main["size"], "color": main["color"],
                "origin_y": selected[0]["origin"][1], "origin_x": selected[0]["origin"][0]}
        original_box = L.rect_union([tuple(s["bbox"]) for s in selected])
        align = L.guess_alignment(original_box, rect) if kind == "cell" else "left"
        baselines = sorted({round(s["origin"][1], 1) for s in selected})
        gaps = sorted(b - a for a, b in zip(baselines, baselines[1:]))
        if gaps:
            pitch = gaps[len(gaps) // 2]
            if 0.8 * main["size"] <= pitch <= 3 * main["size"]:
                base["pitch"] = pitch
                base["pitch_size"] = main["size"]
    else:
        base = _style_defaults(spans_all, rect)
        base["origin_x"] = rect[0]
        original_box = None
        align = base["align"] if kind == "cell" else "left"

    size = _num(style.get("size", base["size"]), "size", 3, 400)
    align = style.get("align", align)
    if align not in ("left", "center", "right"):
        raise _fail("Alignment must be left, center or right.")
    color = L.color_to_rgb_floats(style.get("color") if style.get("color") else base["color"])

    fonts = Fonts(doc)
    bystanders = _redact_selection(page, spans_all, selected) if selected else []

    if text.strip():
        choice = fonts.choose(page, base["font"], base["flags"], text, style.get("bold"), style.get("italic"))
        choice.register(page)
        overflow = _draw_text(page, choice, text, size, color, align, kind, rect, original_box, base, spans_all, selected)
    else:
        choice, overflow = None, False

    _restore_bystanders(page, fonts, bystanders)
    return {
        "substituted_font": bool(choice and choice.substituted and selected),
        "font_used": choice.name if choice else None,
        "overflow": overflow,
    }


def _right_limit(page, spans_all, selected, rect: L.Rect) -> float:
    """How far a loose line may grow to the right before hitting other text or the margin."""
    limit = page.rect.x1 - 18
    chosen = {id(s) for s in selected}
    for s in spans_all:
        if id(s) in chosen:
            continue
        sb = s["bbox"]
        same_row = min(sb[3], rect[3]) - max(sb[1], rect[1]) > 0.5 * (rect[3] - rect[1])
        if same_row and sb[0] >= rect[2] - 1:
            limit = min(limit, sb[0] - 3)
    return max(limit, rect[2])


def _draw_text(page, choice, text, size, color, align, kind, rect, original_box, base, spans_all, selected) -> bool:
    measure = lambda t, s: choice.width(t, s)  # noqa: E731
    overflow = False

    if kind == "cell":
        pad = 1.5
        box = (rect[0] + pad, rect[1] + 0.5, rect[2] - pad, rect[3] - 0.5)
        lines, size = L.fit_text(text, box[2] - box[0], box[3] - box[1], size, measure, wrap=True)
        line_h = size * L.LINE_HEIGHT
        block_h = line_h * len(lines)
        if block_h > (box[3] - box[1]) + 0.5:
            overflow = True
        if len(lines) == 1 and base.get("origin_y") is not None:
            first_baseline = base["origin_y"]
        else:
            top = box[1] + max(0.0, ((box[3] - box[1]) - block_h) / 2)
            first_baseline = top + size * 0.95
    elif kind == "block":
        box = rect
        lines, size = L.fit_text(text, box[2] - box[0], None, size, measure, wrap=True)
        # Reproduce the paragraph's own line spacing (scaled if the size changed).
        line_h = base["pitch"] * size / base["pitch_size"] if base.get("pitch") else size * L.LINE_HEIGHT
        first_baseline = base["origin_y"] if base.get("origin_y") is not None else box[1] + size
        overflow = first_baseline + line_h * (len(lines) - 1) > page.rect.y1 - PAGE_MARGIN
    elif kind == "free" and rect[2] - rect[0] >= 20:
        box = rect
        lines, size = L.fit_text(text, box[2] - box[0], None, size, measure, wrap=True)
        line_h = size * L.LINE_HEIGHT
        first_baseline = box[1] + size
    else:  # a single line
        right = _right_limit(page, spans_all, selected, rect) if kind == "line" else page.rect.x1 - 18
        box = (rect[0], rect[1], max(right, rect[0] + 10), rect[3])
        lines, size = L.fit_text(text, box[2] - box[0], None, size, measure, wrap=False)
        line_h = size * L.LINE_HEIGHT
        first_baseline = base["origin_y"] if base.get("origin_y") is not None else rect[1] + size
        if kind == "line" and original_box and align != "left":
            box = (original_box[0], rect[1], original_box[2], rect[3])  # keep right/centre alignment anchored

    for index, line in enumerate(lines):
        if not line:
            continue
        width = measure(line, size)
        x = L.aligned_x(box, width, align)
        x = max(page.rect.x0 + 1, min(x, page.rect.x1 - width - 1)) if width < page.rect.width else x
        page.insert_text(
            fitz.Point(x, first_baseline + index * line_h), line,
            fontname=choice.name, fontsize=size, color=color,
        )
    return overflow


def clear_text(doc, op: dict) -> dict:
    page = _page_for(doc, op.get("page"))
    rect = L.clamp_rect(_rect(op.get("rect")), tuple(page.rect))
    mode = op.get("mode", "text")
    if mode not in ("text", "everything"):
        raise _fail("Mode must be text or everything.")

    if mode == "everything":
        page.add_redact_annot(fitz.Rect(*rect), fill=(1, 1, 1))
        _apply_redactions(page, images=IMG_PIXELS, graphics=LINE_COVERED)
        return {}

    spans_all = _all_spans(_page_dict(page))
    selected = [s for s in spans_all if _span_selected(s, rect)]
    if not selected:
        return {"nothing_found": True}
    fonts = Fonts(doc)
    bystanders = _redact_selection(page, spans_all, selected)
    _restore_bystanders(page, fonts, bystanders)
    return {}


def add_text(doc, op: dict) -> dict:
    style = op.get("style") or {}
    page = _page_for(doc, op.get("page"))
    rect = _rect(op.get("rect"))
    text = _clean_text(op.get("text", ""))
    if not text.strip():
        raise _fail("Type some text to add.")
    fonts = Fonts(doc)
    choice = fonts.choose(page, "Helvetica", 0, text, style.get("bold"), style.get("italic"))
    choice.register(page)
    size = _num(style.get("size", 12), "size", 3, 400)
    color = L.color_to_rgb_floats(style.get("color") or "#111827")
    align = style.get("align", "left")
    base = {"origin_y": None}
    overflow = _draw_text(page, choice, text, size, color, align, "free", rect, None, base, [], [])
    return {"overflow": overflow}


def add_image(doc, op: dict) -> dict:
    page = _page_for(doc, op.get("page"), upright=False)
    rect = _rect(op.get("rect"))
    if rect[2] - rect[0] < 2 or rect[3] - rect[1] < 2:
        raise _fail("The image area is too small.")
    try:
        payload = op.get("data", "")
        if "," in payload[:100]:
            payload = payload.split(",", 1)[1]
        raw = base64.b64decode(payload, validate=False)
    except Exception:
        raise _fail("The image couldn't be read.")
    if not raw or len(raw) > MAX_IMAGE_BYTES:
        raise _fail("Images must be under 8 MB.")
    try:
        from PIL import Image
        with Image.open(io.BytesIO(raw)) as probe:
            probe.verify()
    except Exception:
        raise _fail("That isn't a valid image.")
    page.insert_image(fitz.Rect(*rect), stream=raw, keep_proportion=True, overlay=True)
    return {}


# =====================================================================================
# Structural operations: rows and columns
# =====================================================================================
def _content_bottom_right(page) -> tuple[float, float]:
    """Lowest / right-most visible content, ignoring page-sized backgrounds."""
    bottom = right = 0.0
    area = page.rect.width * page.rect.height
    for span in _all_spans(_page_dict(page)):
        bottom, right = max(bottom, span["bbox"][3]), max(right, span["bbox"][2])
    try:
        for drawing in page.get_drawings():
            r = drawing.get("rect")
            if r is None or r.width * r.height > 0.9 * area:
                continue
            bottom, right = max(bottom, r.y1), max(right, r.x1)
    except Exception:
        pass
    return bottom, right


def _recompose(doc, page, pieces: list[dict]) -> None:
    """
    Replace the page's content with several clipped, shifted replays of itself.

    Each piece is {"clips": [rect, …] (source-space, top-left origin), "dx": float, "dy": float}
    where dx/dy move the clipped content right/down. Replaying the stream inline —
    rather than wrapping it in form XObjects — keeps every replay independent, so a
    later text edit (redaction) only touches the copy that is actually visible there.
    """
    if page.rotation != 0:
        raise _fail("This page is rotated. Rotate it upright first, then edit.", 422)

    page.clean_contents(sanitize=True)
    xrefs = page.get_contents()
    content = page.read_contents()
    if not xrefs or not content.strip():
        raise _fail("This page has no content to rearrange.", 422)
    if len(content) * len(pieces) > MAX_PAGE_CONTENT_BYTES:
        raise _fail("This page has been rearranged as far as it can go. Download it, then re-open the file to continue.", 409)

    to_pdf = ~page.transformation_matrix
    origin = fitz.Point(0, 0) * to_pdf

    chunks = []
    for piece in pieces:
        shift = fitz.Point(piece["dx"], piece["dy"]) * to_pdf
        sx, sy = shift.x - origin.x, shift.y - origin.y
        ops = ["q"]
        if sx or sy:
            ops.append(f"1 0 0 1 {sx:.4f} {sy:.4f} cm")
        for clip in piece["clips"]:
            r = fitz.Rect(*clip) * to_pdf
            r.normalize()
            ops.append(f"{r.x0:.4f} {r.y0:.4f} {r.width:.4f} {r.height:.4f} re")
        ops.append("W n")
        chunks.append(("\n".join(ops) + "\n").encode() + content + b"\nQ\n")

    doc.update_stream(xrefs[0], b"".join(chunks))
    for extra in xrefs[1:]:
        doc.update_stream(extra, b" ")


def _check_room(page, axis: str, amount: float, allow_overflow: bool, from_coord: float) -> None:
    if allow_overflow or amount <= 0:
        return
    bottom, right = _content_bottom_right(page)
    if axis == "y" and bottom + amount > page.rect.height - PAGE_MARGIN:
        short = bottom + amount - (page.rect.height - PAGE_MARGIN)
        raise _fail(f"There isn't room on the page: the content below would run off the bottom by about {short:.0f} pt. "
                    "Insert anyway to cut it off, or make room first.", 409)
    if axis == "x" and right + amount > page.rect.width - PAGE_MARGIN:
        short = right + amount - (page.rect.width - PAGE_MARGIN)
        raise _fail(f"There isn't room on the page: the table would run off the right edge by about {short:.0f} pt. "
                    "Insert anyway to cut it off.", 409)


def _band(op: dict, key: str) -> tuple[float, float]:
    value = op.get(key)
    if not isinstance(value, (list, tuple)) or len(value) != 2:
        raise _fail(f"“{key}” must be [start, end].")
    a, b = _num(value[0], key), _num(value[1], key)
    low, high = min(a, b), max(a, b)
    if high - low < 2:
        raise _fail("That row or column is too thin.")
    return (low, high)


def insert_rows(doc, op: dict) -> dict:
    page = _page_for(doc, op.get("page"))
    W, H = page.rect.width, page.rect.height
    ref = _band(op, "reference_row")                     # [y0, y1] of the row to copy
    tx0, tx1 = _num(op.get("x0"), "x0"), _num(op.get("x1"), "x1")
    after = bool(op.get("after", True))
    count = int(_num(op.get("count", 1), "count", 1, 10))
    height = ref[1] - ref[0]
    y_ins = ref[1] if after else ref[0]
    total = height * count
    _check_room(page, "y", total, bool(op.get("allow_overflow")), y_ins)

    pieces = [{"clips": [(0, 0, W, y_ins)], "dx": 0, "dy": 0}]
    for i in range(count):
        pieces.append({"clips": [(tx0 - 1, ref[0], tx1 + 1, ref[1])], "dx": 0, "dy": (y_ins - ref[0]) + i * height})
    pieces.append({"clips": [(0, y_ins, W, H)], "dx": 0, "dy": total})
    _recompose(doc, page, pieces)

    # The cloned rows arrive with the reference row's text; wipe it, keeping rules and fills.
    page = doc[op["page"]]
    _strip_text(page, (tx0, y_ins + 0.6, tx1, y_ins + total - 0.6))
    return {"inserted": count}


def delete_rows(doc, op: dict) -> dict:
    page = _page_for(doc, op.get("page"))
    W, H = page.rect.width, page.rect.height
    y0, y1 = _band(op, "row")
    _recompose(doc, page, [
        {"clips": [(0, 0, W, y0)], "dx": 0, "dy": 0},
        {"clips": [(0, y1, W, H)], "dx": 0, "dy": -(y1 - y0)},
    ])
    return {}


def insert_columns(doc, op: dict) -> dict:
    page = _page_for(doc, op.get("page"))
    W, H = page.rect.width, page.rect.height
    ref = _band(op, "reference_col")
    ty0, ty1 = _num(op.get("y0"), "y0"), _num(op.get("y1"), "y1")
    after = bool(op.get("after", True))
    count = int(_num(op.get("count", 1), "count", 1, 10))
    width = ref[1] - ref[0]
    x_ins = ref[1] if after else ref[0]
    total = width * count
    _check_room(page, "x", total, bool(op.get("allow_overflow")), x_ins)

    pieces = [
        {"clips": [(0, 0, W, ty0), (0, ty1, W, H)], "dx": 0, "dy": 0},
        {"clips": [(0, ty0, x_ins, ty1)], "dx": 0, "dy": 0},
    ]
    for i in range(count):
        pieces.append({"clips": [(ref[0], ty0, ref[1], ty1)], "dx": (x_ins - ref[0]) + i * width, "dy": 0})
    pieces.append({"clips": [(x_ins, ty0, W, ty1)], "dx": total, "dy": 0})
    _recompose(doc, page, pieces)

    page = doc[op["page"]]
    _strip_text(page, (x_ins + 0.6, ty0 + 0.6, x_ins + total - 0.6, ty1 - 0.6))
    return {"inserted": count}


def delete_columns(doc, op: dict) -> dict:
    page = _page_for(doc, op.get("page"))
    W, H = page.rect.width, page.rect.height
    x0, x1 = _band(op, "col")
    ty0, ty1 = _num(op.get("y0"), "y0"), _num(op.get("y1"), "y1")
    _recompose(doc, page, [
        {"clips": [(0, 0, W, ty0), (0, ty1, W, H)], "dx": 0, "dy": 0},
        {"clips": [(0, ty0, x0, ty1)], "dx": 0, "dy": 0},
        {"clips": [(x1, ty0, W, ty1)], "dx": -(x1 - x0), "dy": 0},
    ])
    return {}


# =====================================================================================
# Dispatcher
# =====================================================================================
_OPERATIONS = {
    "replace_text": replace_text,
    "clear_text": clear_text,
    "add_text": add_text,
    "add_image": add_image,
    "insert_rows": insert_rows,
    "delete_rows": delete_rows,
    "insert_columns": insert_columns,
    "delete_columns": delete_columns,
}


def apply_ops(doc, ops: list) -> list[dict]:
    """Apply operations in order. The first failure aborts the whole batch (caller discards the doc)."""
    if not isinstance(ops, list) or not ops:
        raise _fail("There was nothing to apply.")
    if len(ops) > MAX_OPS_PER_BATCH:
        raise _fail(f"Too many changes at once (limit {MAX_OPS_PER_BATCH}).")

    results = []
    for index, op in enumerate(ops):
        if not isinstance(op, dict) or op.get("op") not in _OPERATIONS:
            raise _fail(f"Change {index + 1}: unknown operation.")
        try:
            results.append(_OPERATIONS[op["op"]](doc, op))
        except ApiError as error:
            raise ApiError(error.status_code, error.message if len(ops) == 1 else f"Change {index + 1}: {error.message}") from error
    return results


def open_document(path: str):
    try:
        doc = fitz.open(path)
    except Exception as error:
        raise ApiError(422, "That PDF couldn't be opened. It may be damaged.") from error
    if doc.needs_pass:
        doc.close()
        raise ApiError(422, "This PDF is password-protected. Remove the password first, then edit it.")
    if not doc.is_pdf:
        doc.close()
        raise ApiError(415, "That isn't a PDF.")
    return doc


def describe_document(doc) -> dict:
    return {
        "page_count": doc.page_count,
        "pages": [
            {"width": round(p.rect.width, 2), "height": round(p.rect.height, 2), "rotation": p.rotation}
            for p in doc
        ],
    }
