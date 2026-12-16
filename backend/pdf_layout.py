"""
pdf_layout.py
Pure geometry and text-layout helpers for the PDF editor. No PyMuPDF import, so
everything here is unit-testable. Rectangles are (x0, y0, x1, y1) tuples in PDF
points with the origin at the top-left (PyMuPDF's convention).
"""

from __future__ import annotations

from typing import Callable, Iterable, Sequence

Rect = tuple[float, float, float, float]

MIN_FONT_SIZE = 5.0
LINE_HEIGHT = 1.2


# ---------------------------------------------------------------------------
# Rectangles
# ---------------------------------------------------------------------------
def rect_union(rects: Iterable[Rect]) -> Rect | None:
    rects = list(rects)
    if not rects:
        return None
    return (
        min(r[0] for r in rects), min(r[1] for r in rects),
        max(r[2] for r in rects), max(r[3] for r in rects),
    )


def rect_intersects(a: Rect, b: Rect) -> bool:
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def rect_contains_point(r: Rect, x: float, y: float) -> bool:
    return r[0] <= x <= r[2] and r[1] <= y <= r[3]


def rect_center(r: Rect) -> tuple[float, float]:
    return ((r[0] + r[2]) / 2, (r[1] + r[3]) / 2)


def inflate(r: Rect, dx: float, dy: float | None = None) -> Rect:
    dy = dx if dy is None else dy
    return (r[0] - dx, r[1] - dy, r[2] + dx, r[3] + dy)


def clamp_rect(r: Rect, bounds: Rect) -> Rect:
    return (
        max(bounds[0], min(r[0], bounds[2])), max(bounds[1], min(r[1], bounds[3])),
        max(bounds[0], min(r[2], bounds[2])), max(bounds[1], min(r[3], bounds[3])),
    )


# ---------------------------------------------------------------------------
# Clustering — turns a pile of coordinates into rows / columns
# ---------------------------------------------------------------------------
def cluster_values(values: Iterable[float], tolerance: float = 2.0) -> list[float]:
    """Merge nearby numbers into their mean: [10.1, 10.9, 50] -> [10.5, 50]."""
    ordered = sorted(values)
    if not ordered:
        return []
    groups: list[list[float]] = [[ordered[0]]]
    for value in ordered[1:]:
        if value - groups[-1][-1] <= tolerance:
            groups[-1].append(value)
        else:
            groups.append([value])
    return [sum(g) / len(g) for g in groups]


def nearest_index(edges: Sequence[float], value: float) -> int:
    return min(range(len(edges)), key=lambda i: abs(edges[i] - value))


def grid_from_cells(cells: Sequence[Rect], tolerance: float = 2.0) -> tuple[list[float], list[float]]:
    """Return (column_edges, row_edges) for a set of cell rectangles."""
    xs = cluster_values([c[0] for c in cells] + [c[2] for c in cells], tolerance)
    ys = cluster_values([c[1] for c in cells] + [c[3] for c in cells], tolerance)
    return xs, ys


def cell_position(cell: Rect, col_edges: Sequence[float], row_edges: Sequence[float]) -> tuple[int, int, int, int]:
    """(row, col, rowspan, colspan) of `cell` within the grid."""
    c0 = nearest_index(col_edges, cell[0])
    c1 = nearest_index(col_edges, cell[2])
    r0 = nearest_index(row_edges, cell[1])
    r1 = nearest_index(row_edges, cell[3])
    return r0, c0, max(1, r1 - r0), max(1, c1 - c0)


# ---------------------------------------------------------------------------
# Text layout
# ---------------------------------------------------------------------------
Measure = Callable[[str, float], float]  # (text, font_size) -> width in points


def wrap_text(text: str, max_width: float, size: float, measure: Measure) -> list[str]:
    """Greedy word wrap that respects explicit newlines and breaks over-long words."""
    lines: list[str] = []
    for paragraph in text.split("\n"):
        words = paragraph.split(" ")
        current = ""
        for word in words:
            candidate = word if not current else f"{current} {word}"
            if measure(candidate, size) <= max_width or not current:
                current = candidate
            else:
                lines.append(current)
                current = word
            # A single word wider than the box: hard-break it by characters.
            while measure(current, size) > max_width and len(current) > 1:
                cut = len(current) - 1
                while cut > 1 and measure(current[:cut], size) > max_width:
                    cut -= 1
                lines.append(current[:cut])
                current = current[cut:]
        lines.append(current)
    return lines


def fit_text(
    text: str,
    box_width: float,
    box_height: float | None,
    size: float,
    measure: Measure,
    *,
    wrap: bool,
    min_size: float = MIN_FONT_SIZE,
) -> tuple[list[str], float]:
    """
    Choose a font size and line breaks that make `text` fit the box.

    - wrap=False (a loose line): never wraps; shrinks, down to 80% of the
      original size at most, and otherwise lets the line run on.
    - wrap=True (a table cell / paragraph): wraps, then shrinks until the lines
      fit the height. If nothing fits, returns the smallest attempt so the
      caller can decide to grow the box downward.
    """
    if not wrap:
        lines = text.split("\n")
        widest = max((measure(line, size) for line in lines), default=0)
        if widest <= box_width or widest == 0:
            return lines, size
        floor = max(min_size, size * 0.8)
        shrunk = max(floor, size * box_width / widest)
        return lines, round(shrunk, 2)

    current = size
    best: tuple[list[str], float] | None = None
    while current >= min_size - 1e-6:
        lines = wrap_text(text, box_width, current, measure)
        best = (lines, current)
        if box_height is None or len(lines) * current * LINE_HEIGHT <= box_height + 0.5:
            return best
        current = round(current - 0.5, 2)
    return best if best else ([text], size)


def aligned_x(box: Rect, line_width: float, align: str, padding: float = 0.0) -> float:
    if align == "right":
        return box[2] - padding - line_width
    if align == "center":
        return (box[0] + box[2]) / 2 - line_width / 2
    return box[0] + padding


def guess_alignment(text_bbox: Rect, cell: Rect, tolerance: float = 2.5) -> str:
    """Infer left/center/right from where the original text sat inside its cell."""
    left_gap = text_bbox[0] - cell[0]
    right_gap = cell[2] - text_bbox[2]
    if abs(left_gap - right_gap) <= tolerance and left_gap > tolerance:
        return "center"
    if right_gap + tolerance < left_gap:
        return "right"
    return "left"


# ---------------------------------------------------------------------------
# Row / column geometry for structural edits
# ---------------------------------------------------------------------------
def reference_band(bands: Sequence[tuple[float, float]], index: int, after: bool) -> tuple[tuple[float, float], float]:
    """
    For inserting next to band `index`: returns (band_to_clone, boundary) where
    boundary is the coordinate at which the new band's top (or left) edge goes.
    """
    if not 0 <= index < len(bands):
        raise ValueError("That row or column doesn't exist.")
    band = bands[index]
    return band, (band[1] if after else band[0])


def color_to_rgb_floats(color: int | Sequence[float] | None) -> tuple[float, float, float]:
    """Accept PyMuPDF's sRGB int, a 0-1 float triple, or '#rrggbb'; return 0-1 floats."""
    if color is None:
        return (0.0, 0.0, 0.0)
    if isinstance(color, str):
        value = color.lstrip("#")
        if len(value) != 6:
            return (0.0, 0.0, 0.0)
        return tuple(int(value[i:i + 2], 16) / 255 for i in (0, 2, 4))  # type: ignore[return-value]
    if isinstance(color, int):
        return (((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255)
    values = tuple(float(v) for v in color)
    return values[:3] if len(values) >= 3 else (0.0, 0.0, 0.0)  # type: ignore[return-value]


def rgb_int_to_hex(color: int) -> str:
    return f"#{(color >> 16) & 255:02x}{(color >> 8) & 255:02x}{color & 255:02x}"
