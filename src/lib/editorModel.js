// Pure helpers that turn the server's page analysis into things the editor can click.
// No React, no DOM — easy to test.

export const center = (r) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
export const inRect = (r, x, y) => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];

export function styleFromLine(line) {
  if (!line) return { size: 11, color: "#111827", bold: false, italic: false, font: "" };
  return { size: line.size, color: line.color, bold: line.bold, italic: line.italic, font: line.font };
}

/** Lines whose centre falls inside `rect`, in reading order. */
export function linesInside(blocks, rect) {
  const found = [];
  for (const block of blocks || []) {
    for (const line of block.lines) {
      const [cx, cy] = center(line.bbox);
      if (inRect(rect, cx, cy)) found.push(line);
    }
  }
  return found.sort((a, b) => a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0]);
}

export function cellAt(tables, x, y) {
  for (let t = 0; t < (tables || []).length; t += 1) {
    const cell = tables[t].cells.find((c) => inRect(c.bbox, x, y));
    if (cell) return { table: t, cell };
  }
  return null;
}

/** Everything clickable on a page: table cells first, then loose lines. */
export function buildTargets(analysis, tables = analysis?.tables || []) {
  if (!analysis) return [];
  const targets = [];

  tables.forEach((table, t) => {
    table.cells.forEach((cell) => {
      const lines = linesInside(analysis.blocks, cell.bbox);
      targets.push({
        id: `cell-${t}-${cell.r}-${cell.c}`,
        kind: "cell",
        rect: cell.bbox,
        text: lines.length ? lines.map((l) => l.text.trim()).join(" ").trim() : cell.text || "",
        style: styleFromLine(lines[0]),
        hasText: lines.length > 0,
        table: t,
        r: cell.r,
        c: cell.c,
      });
    });
  });

  analysis.blocks.forEach((block, b) => {
    block.lines.forEach((line, l) => {
      const [cx, cy] = center(line.bbox);
      if (cellAt(tables, cx, cy)) return; // already reachable as a cell
      targets.push({
        id: `line-${b}-${l}`,
        kind: "line",
        rect: line.bbox,
        text: line.text,
        style: styleFromLine(line),
        hasText: true,
        block: b,
        paragraphLines: block.lines.length,
      });
    });
  });
  return targets;
}

/** The whole paragraph a line belongs to, as an editable target. */
export function paragraphTarget(analysis, blockIndex) {
  const block = analysis?.blocks?.[blockIndex];
  if (!block) return null;
  return {
    id: `block-${blockIndex}`,
    kind: "block",
    rect: block.bbox,
    text: block.lines.map((l) => l.text.trim()).join(" ").replace(/\s+/g, " ").trim(),
    style: styleFromLine(block.lines[0]),
    hasText: true,
    block: blockIndex,
    paragraphLines: block.lines.length,
  };
}

/** Which style fields did the user actually change? Only those are sent, so untouched text keeps its original font. */
export function styleChanges(original, current, alignTouched) {
  const out = {};
  if (Math.abs(current.size - original.size) > 0.01) out.size = current.size;
  if (current.color.toLowerCase() !== (original.color || "").toLowerCase()) out.color = current.color;
  if (current.bold !== original.bold) out.bold = current.bold;
  if (current.italic !== original.italic) out.italic = current.italic;
  if (alignTouched) out.align = current.align;
  return out;
}

/** Replace the auto-detected tables that overlap a user-drawn one. */
export function mergeTables(auto, custom) {
  const overlaps = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  return [...auto.filter((t) => !custom.some((c) => overlaps(t.bbox, c.bbox))), ...custom];
}
