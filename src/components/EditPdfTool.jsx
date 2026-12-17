"use client";

// PDF editor workspace.
//
// All the heavy lifting happens on the server (api/pdf_editor.py): it reads the
// page's real structure — lines, paragraphs, table grids — and rewrites only
// what you change. This component is the front of that: it shows the current
// version of the PDF, lays clickable targets over it, and sends small
// "operations" (replace this text, insert a row below…). Every operation makes a
// new version on the server, so undo/redo is just switching versions.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Document, Page, pdfjs } from "react-pdf";
import {
  ArrowLeft, ChevronLeft, ChevronRight, Image as ImageIcon, Loader2, MousePointer2,
  Redo2, Trash2, Type, Undo2, ZoomIn, ZoomOut,
} from "lucide-react";
import { AppShell, PageHeader } from "./AppShell";
import UploadBox from "./UploadBox";
import TextPopover from "./editor/TextPopover";
import { usePendingFiles } from "@/context/FileContext";
import { applyOps, closeSession, getAnalysis, getVersionBlob, openSession } from "@/lib/editorApi";
import { buildTargets, linesInside, mergeTables, paragraphTarget, styleChanges } from "@/lib/editorModel";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

const TOOLS = [
  { id: "edit", label: "Edit text", Icon: MousePointer2, hint: "Click one line to edit it, or drag across any lines to edit them together." },
  { id: "add", label: "Add text", Icon: Type, hint: "Click (or drag a box) where the new text should go." },
  { id: "erase", label: "Erase", Icon: Trash2, hint: "Drag a box over what you want to remove." },
  { id: "table", label: "Table", Icon: null, hint: "Click a table cell, then add or remove its row or column." },
  { id: "image", label: "Image", Icon: ImageIcon, hint: "Choose a picture, then click where it should go." },
];

const toolButton = (active) =>
  `inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${
    active ? "border-primary bg-primary-soft text-primary" : "border-border bg-card hover:bg-muted"
  }`;
const smallButton =
  "inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-sm font-semibold transition-colors hover:bg-muted disabled:opacity-40";

const stemOf = (name) => (name || "document").replace(/\.[^.]+$/, "");

export default function EditPdf() {
  const router = useRouter();
  const { pendingFiles, setPendingFiles, setResult } = usePendingFiles();

  // ---- session & versions --------------------------------------------------
  const [session, setSession] = useState(null);       // { id, filename }
  const [pages, setPages] = useState([]);             // [{width,height,rotation}]
  const [stack, setStack] = useState([0]);            // version history (undo/redo)
  const [pos, setPos] = useState(0);
  const version = stack[pos];

  const [pdfBlob, setPdfBlob] = useState(null);
  const blobCache = useRef(new Map());
  const analysisCache = useRef(new Map());
  const [analysis, setAnalysis] = useState(null);
  const [customTables, setCustomTables] = useState({}); // `${version}:${page}` -> tables drawn by the user

  // ---- view ----------------------------------------------------------------
  const [pageIndex, setPageIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [stageWidth, setStageWidth] = useState(800);
  const [narrow, setNarrow] = useState(false);
  const stageRef = useRef(null);
  const overlayRef = useRef(null);

  // ---- interaction ---------------------------------------------------------
  const [tool, setTool] = useState("edit");
  const [hoverId, setHoverId] = useState(null);
  const [selection, setSelection] = useState(null);   // text target being edited
  const [tableSel, setTableSel] = useState(null);     // { table, r, c }
  const [drag, setDrag] = useState(null);             // { x0,y0,x1,y1 } in points
  const [dragPurpose, setDragPurpose] = useState(null);
  const [erasePending, setErasePending] = useState(null);
  const [pickedImage, setPickedImage] = useState(null); // { dataUrl, ratio }
  const imageInputRef = useRef(null);

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);

  const key = `${version}:${pageIndex}`;
  const page = pages[pageIndex];
  const scale = page ? (Math.min(stageWidth - 32, 880) * zoom) / page.width : 1;
  const pageWidthPx = page ? page.width * scale : 0;
  const pageHeightPx = page ? page.height * scale : 0;
  const currentAnalysis = analysis && analysis.key === key ? analysis.data : null;
  const editable = currentAnalysis ? currentAnalysis.editable : true;

  const tables = useMemo(
    () => (currentAnalysis ? mergeTables(currentAnalysis.tables || [], customTables[key] || []) : []),
    [currentAnalysis, customTables, key],
  );
  const targets = useMemo(() => buildTargets(currentAnalysis, tables), [currentAnalysis, tables]);

  // ---- layout bookkeeping --------------------------------------------------
  useEffect(() => {
    const node = stageRef.current;
    if (!node) return undefined;
    const measure = () => {
      setStageWidth(node.clientWidth);
      setNarrow(window.innerWidth < 700);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [session]);

  useEffect(() => {
    if (!status || status.sticky) return undefined;
    const timer = setTimeout(() => setStatus(null), 6000);
    return () => clearTimeout(timer);
  }, [status]);

  // ---- loading the current version's PDF -----------------------------------
  useEffect(() => {
    if (!session) return undefined;
    let cancelled = false;
    const cached = blobCache.current.get(version);
    if (cached) {
      setPdfBlob(cached);
      return undefined;
    }
    getVersionBlob(session.id, version)
      .then((blob) => {
        blobCache.current.set(version, blob);
        if (!cancelled) setPdfBlob(blob);
      })
      .catch((error) => !cancelled && setStatus({ type: "error", message: error.message, sticky: true }));
    return () => {
      cancelled = true;
    };
  }, [session, version]);

  // ---- loading the page analysis -------------------------------------------
  useEffect(() => {
    if (!session) return undefined;
    const cached = analysisCache.current.get(key);
    if (cached) {
      setAnalysis({ key, data: cached });
      return undefined;
    }
    let cancelled = false;
    getAnalysis(session.id, pageIndex, version)
      .then((data) => {
        analysisCache.current.set(key, data);
        if (!cancelled) setAnalysis({ key, data });
      })
      .catch((error) => !cancelled && setStatus({ type: "error", message: error.message }));
    return () => {
      cancelled = true;
    };
  }, [session, key, pageIndex, version]);

  // ---- helpers -------------------------------------------------------------
  const toPoints = useCallback(
    (event) => {
      const box = overlayRef.current.getBoundingClientRect();
      return [(event.clientX - box.left) / scale, (event.clientY - box.top) / scale];
    },
    [scale],
  );

  const clearInteraction = useCallback(() => {
    setSelection(null);
    setErasePending(null);
    setDrag(null);
    setDragPurpose(null);
  }, []);

  /** Send operations; on success move to the new version. */
  const runOps = useCallback(
    async (ops, { confirmOverflow = false } = {}) => {
      if (!session || busy) return false;
      setBusy(true);
      setStatus(null);
      try {
        const result = await applyOps(session.id, version, ops);
        setPages(result.pages);
        setStack((current) => [...current.slice(0, pos + 1), result.version]);
        setPos((p) => p + 1);
        clearInteraction();
        if (result.results.some((r) => r.overflow)) {
          setStatus({ type: "error", message: "The new text is larger than its space, so it may run past the edge. Try a smaller size." });
        } else if (result.results.some((r) => r.substituted_font)) {
          // Honest about fidelity: the original font wasn't available in full.
          setStatus({ type: "success", message: "Done. The original font can't be reused exactly, so a close match was used for the new text." });
        }
        return true;
      } catch (error) {
        if (error.status === 409 && !confirmOverflow && /isn't room/.test(error.message)) {
          if (window.confirm(`${error.message}\n\nInsert anyway?`)) {
            setBusy(false);
            return runOps(ops.map((op) => ({ ...op, allow_overflow: true })), { confirmOverflow: true });
          }
        } else {
          setStatus({ type: "error", message: error.message });
        }
        return false;
      } finally {
        setBusy(false);
      }
    },
    [session, busy, version, pos, clearInteraction],
  );

  const undo = useCallback(() => {
    if (pos > 0 && !busy) {
      setPos(pos - 1);
      clearInteraction();
    }
  }, [pos, busy, clearInteraction]);

  const redo = useCallback(() => {
    if (pos < stack.length - 1 && !busy) {
      setPos(pos + 1);
      clearInteraction();
    }
  }, [pos, stack.length, busy, clearInteraction]);

  useEffect(() => {
    function onKey(event) {
      const mod = event.metaKey || event.ctrlKey;
      const typing = ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName);
      if (event.key === "Escape") clearInteraction();
      if (mod && !typing && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
      if (mod && !typing && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, clearInteraction]);

  // ---- opening a file --------------------------------------------------------
  async function openFile() {
    const file = pendingFiles[0];
    if (!file) {
      setStatus({ type: "error", message: "Choose a PDF first." });
      return;
    }
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      setStatus({ type: "error", message: "The editor works on PDF files." });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const data = await openSession(file);
      blobCache.current = new Map();
      analysisCache.current = new Map();
      setPages(data.pages);
      setStack([0]);
      setPos(0);
      setPageIndex(0);
      setSession({ id: data.session_id, filename: data.filename || file.name });
    } catch (error) {
      setStatus({ type: "error", message: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (!session || busy) return;
    setBusy(true);
    try {
      const blob = blobCache.current.get(version) || (await getVersionBlob(session.id, version));
      setResult({
        blob,
        url: window.URL.createObjectURL(blob),
        filename: `${stemOf(session.filename)}-edited.pdf`,
        contentType: "application/pdf",
        toolLabel: "Edit PDF",
        toolSlug: "edit-pdf",
      });
      closeSession(session.id);
      router.push("/preview");
    } catch (error) {
      setStatus({ type: "error", message: error.message });
      setBusy(false);
    }
  }

  function leave() {
    if (stack.length > 1 && pos > 0 && !window.confirm("You have edits that haven't been saved. Leave without finishing?")) return;
    if (session) closeSession(session.id);
    if (window.history.length > 1) router.back();
    else router.push("/");
  }

  // ---- text editing --------------------------------------------------------
  function selectTarget(target) {
    setTableSel(target.kind === "cell" ? { table: target.table, r: target.r, c: target.c } : null);
    setSelection({
      ...target,
      canParagraph: target.kind === "line" && target.paragraphLines > 1,
      editorStyle: { ...target.style, align: "left" },
    });
  }

  function selectRegion(rect) {
    const lines = linesInside(currentAnalysis?.blocks, rect);
    if (!lines.length) {
      setStatus({ type: "error", message: "Drag over the text lines you want to edit together." });
      return;
    }
    const target = {
      id: `group-${pageIndex}-${Date.now()}`,
      kind: "block",
      rect,
      text: lines.map((line) => line.text.trim()).filter(Boolean).join(" "),
      style: lines[0] ? { size: lines[0].size, color: lines[0].color, bold: lines[0].bold, italic: lines[0].italic, font: lines[0].font } : {},
      hasText: true,
      paragraphLines: lines.length,
    };
    selectTarget(target);
  }

  function applyText({ text, style, alignTouched }) {
    if (!selection) return;
    const changes = styleChanges(selection.style, style, alignTouched);
    runOps([
      {
        op: selection.kind === "free" ? "add_text" : "replace_text",
        page: pageIndex,
        kind: selection.kind,
        rect: selection.rect,
        text,
        style: selection.kind === "free" ? { size: style.size, color: style.color, bold: style.bold, italic: style.italic, align: style.align } : changes,
      },
    ]);
  }

  function clearSelectionText() {
    if (!selection) return;
    runOps([{ op: "replace_text", page: pageIndex, kind: selection.kind, rect: selection.rect, text: "", style: {} }]);
  }

  // ---- table operations ------------------------------------------------------
  const activeTable = tableSel ? tables[tableSel.table] : null;

  function tableOp(kind, direction) {
    if (!activeTable || !tableSel) return;
    const common = { page: pageIndex, count: 1 };
    const [x0, y0, x1, y1] = activeTable.bbox;
    const row = activeTable.rows[tableSel.r];
    const col = activeTable.cols[tableSel.c];
    if (kind === "row") {
      if (direction === "delete") runOps([{ op: "delete_rows", page: pageIndex, row }]);
      else runOps([{ op: "insert_rows", ...common, reference_row: row, x0, x1, after: direction === "below" }]);
    } else if (direction === "delete") {
      runOps([{ op: "delete_columns", page: pageIndex, col, y0, y1 }]);
    } else {
      runOps([{ op: "insert_columns", ...common, reference_col: col, y0, y1, after: direction === "right" }]);
    }
  }

  // ---- pointer handling on the page ---------------------------------------------
  function onOverlayPointerDown(event) {
    if (busy || !editable) return;
    const [x, y] = toPoints(event);

    if (tool === "edit") {
      overlayRef.current.setPointerCapture?.(event.pointerId);
      setDragPurpose("select");
      setDrag({ x0: x, y0: y, x1: x, y1: y });
      setSelection(null);
      setErasePending(null);
      return;
    }

    if (event.target !== overlayRef.current) return;
    if (tool === "add" || tool === "erase" || tool === "tablearea") {
      overlayRef.current.setPointerCapture?.(event.pointerId);
      setDragPurpose(tool);
      setDrag({ x0: x, y0: y, x1: x, y1: y });
      setSelection(null);
      setErasePending(null);
    } else if (tool === "image" && pickedImage) {
      const width = Math.min(180, page.width - x - 4);
      const height = width * pickedImage.ratio;
      runOps([{ op: "add_image", page: pageIndex, rect: [x, y, x + width, y + height], data: pickedImage.dataUrl }]);
    } else {
      clearInteraction();
    }
  }

  function onOverlayPointerMove(event) {
    if (!drag) return;
    const [x, y] = toPoints(event);
    setDrag((d) => d && { ...d, x1: x, y1: y });
  }

  async function onOverlayPointerUp() {
    if (!drag) return;
    const rect = [Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.max(drag.x0, drag.x1), Math.max(drag.y0, drag.y1)];
    const big = rect[2] - rect[0] > 6 || rect[3] - rect[1] > 6;
    const purpose = dragPurpose;
    setDrag(null);
    setDragPurpose(null);

    if (purpose === "select") {
      if (big) {
        selectRegion(rect);
      } else {
        const target = targets.find((item) => drag.x0 >= item.rect[0] && drag.x0 <= item.rect[2] && drag.y0 >= item.rect[1] && drag.y0 <= item.rect[3]);
        if (target) selectTarget(target);
        else clearInteraction();
      }
    } else if (purpose === "add") {
      const box = big ? rect : [rect[0], rect[1], Math.min(page.width - 10, rect[0] + 220), rect[1] + 18];
      setSelection({
        id: "new", kind: "free", rect: box, text: "", hasText: false, canParagraph: false,
        style: { size: 12, color: "#111827", bold: false, italic: false, font: "" },
        editorStyle: { size: 12, color: "#111827", bold: false, italic: false, align: "left" },
      });
    } else if (purpose === "erase" && big) {
      setErasePending(rect);
    } else if (purpose === "tablearea" && big) {
      setBusy(true);
      try {
        const data = await getAnalysis(session.id, pageIndex, version, rect);
        if (!data.tables.length) {
          setStatus({ type: "error", message: "No table found there. Drag a box that covers the whole table, including its header row." });
        } else {
          setCustomTables((current) => ({ ...current, [key]: [...(current[key] || []), ...data.tables] }));
          setStatus({ type: "success", message: `Found a table with ${data.tables[0].rows.length} rows and ${data.tables[0].cols.length} columns.` });
          setTool("table");
        }
      } catch (error) {
        setStatus({ type: "error", message: error.message });
      } finally {
        setBusy(false);
      }
    }
  }

  function onPickImage(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setStatus({ type: "error", message: "Choose an image file." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const probe = new window.Image();
      probe.onload = () => {
        setPickedImage({ dataUrl: reader.result, ratio: probe.naturalHeight / probe.naturalWidth });
        setStatus({ type: "success", message: "Now click on the page where the picture should go." });
      };
      probe.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function chooseTool(id) {
    clearInteraction();
    setTool(id);
    if (id === "image") imageInputRef.current?.click();
  }

  // ======================================================================================
  // Upload step
  // ======================================================================================
  if (!session) {
    return (
      <AppShell>
        <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
          <PageHeader
            eyebrow="Edit"
            title="Edit PDF"
            description="Change any text, fill or reshape tables, insert rows and columns, erase what you don't need and add text or pictures. Works on text-based PDFs, including ones with tables with or without borders."
          />
          <div className="mt-8 space-y-6">
            <UploadBox
              files={pendingFiles}
              onFilesSelected={setPendingFiles}
              accept=".pdf,application/pdf"
              hint="A PDF with selectable text (not a scan)"
            />
            <div className="flex justify-end">
              <button className="primary-button min-w-48" onClick={openFile} disabled={busy || pendingFiles.length === 0}>
                {busy ? <><Loader2 className="size-4 animate-spin" /> Opening…</> : "Open in editor"}
              </button>
            </div>
            {status && <p role="alert" className={`status-message ${status.type}`}>{status.message}</p>}
          </div>
        </div>
      </AppShell>
    );
  }

  // ======================================================================================
  // Editor
  // ======================================================================================
  const activeTool = TOOLS.find((t) => t.id === tool);
  const selectionPx = selection && {
    left: selection.rect[0] * scale,
    top: selection.rect[1] * scale,
    width: (selection.rect[2] - selection.rect[0]) * scale,
    height: (selection.rect[3] - selection.rect[1]) * scale,
  };
  const popoverAnchor = selectionPx && {
    left: Math.max(4, Math.min(selectionPx.left, pageWidthPx - 360)),
    top: selectionPx.top + selectionPx.height + 8 + 360 > pageHeightPx + 200 ? Math.max(4, selectionPx.top - 340) : selectionPx.top + selectionPx.height + 8,
  };

  return (
    <AppShell wide>
      <div className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-6">
        {/* ---- toolbar ---- */}
        <div className="sticky top-16 z-20 -mx-1 rounded-2xl border border-border bg-background/95 p-2 shadow-soft backdrop-blur">
          <div className="flex flex-wrap items-center gap-2">
            <button className={smallButton} onClick={leave} aria-label="Back"><ArrowLeft className="size-4" /></button>
            <button className={smallButton} onClick={undo} disabled={pos === 0 || busy} aria-label="Undo"><Undo2 className="size-4" /></button>
            <button className={smallButton} onClick={redo} disabled={pos >= stack.length - 1 || busy} aria-label="Redo"><Redo2 className="size-4" /></button>
            <span className="mx-1 hidden h-6 w-px bg-border sm:block" />

            <div className="flex flex-wrap gap-1.5">
              {TOOLS.map(({ id, label, Icon }) => (
                <button key={id} className={toolButton(tool === id)} onClick={() => chooseTool(id)} disabled={!editable}>
                  {Icon ? <Icon className="size-4" /> : <span aria-hidden className="text-base leading-none">▦</span>}
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>

            <div className="ml-auto flex items-center gap-1.5">
              <button className={smallButton} onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} aria-label="Zoom out"><ZoomOut className="size-4" /></button>
              <span className="w-12 text-center text-sm font-semibold tabular-nums">{Math.round(zoom * 100)}%</span>
              <button className={smallButton} onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))} aria-label="Zoom in"><ZoomIn className="size-4" /></button>
              <button className="primary-button" onClick={finish} disabled={busy}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null} Finish
              </button>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-sm">
            <p className="text-muted-foreground">{!editable ? "This page is rotated — rotate it upright to edit it." : activeTool?.hint}</p>
            <div className="flex items-center gap-1">
              <button className={smallButton} onClick={() => { clearInteraction(); setPageIndex((p) => Math.max(0, p - 1)); }} disabled={pageIndex === 0} aria-label="Previous page"><ChevronLeft className="size-4" /></button>
              <span className="px-2 font-semibold tabular-nums">Page {pageIndex + 1} / {pages.length}</span>
              <button className={smallButton} onClick={() => { clearInteraction(); setPageIndex((p) => Math.min(pages.length - 1, p + 1)); }} disabled={pageIndex >= pages.length - 1} aria-label="Next page"><ChevronRight className="size-4" /></button>
            </div>
          </div>

          {tool === "table" && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-primary-soft px-3 py-2 text-sm">
              {activeTable && tableSel ? (
                <>
                  <span className="font-semibold text-primary">Row {tableSel.r + 1}</span>
                  <button className={smallButton} onClick={() => tableOp("row", "above")} disabled={busy}>Insert above</button>
                  <button className={smallButton} onClick={() => tableOp("row", "below")} disabled={busy}>Insert below</button>
                  <button className={smallButton} onClick={() => tableOp("row", "delete")} disabled={busy || activeTable.rows.length < 2}>Delete row</button>
                  <span className="mx-1 h-5 w-px bg-border" />
                  <span className="font-semibold text-primary">Column {tableSel.c + 1}</span>
                  <button className={smallButton} onClick={() => tableOp("col", "left")} disabled={busy}>Insert left</button>
                  <button className={smallButton} onClick={() => tableOp("col", "right")} disabled={busy}>Insert right</button>
                  <button className={smallButton} onClick={() => tableOp("col", "delete")} disabled={busy || activeTable.cols.length < 2}>Delete column</button>
                </>
              ) : (
                <span className="text-primary">{tables.length ? "Click a cell in a highlighted table." : "No table detected on this page."}</span>
              )}
              <button className={`${smallButton} ml-auto`} onClick={() => { clearInteraction(); setTool("tablearea"); }}>
                Table not found? Select its area
              </button>
            </div>
          )}
          {tool === "tablearea" && (
            <p className="mt-2 rounded-xl bg-primary-soft px-3 py-2 text-sm font-semibold text-primary">
              Drag a box around the whole table (including borders and the header row).
            </p>
          )}
        </div>

        {status && (
          <p role="alert" className={`status-message ${status.type}`}>{status.message}</p>
        )}

        {/* ---- page ---- */}
        <div ref={stageRef} className="mt-4 overflow-auto rounded-3xl bg-canvas p-3 sm:p-6" style={{ minHeight: "60vh" }}>
          {page && pdfBlob ? (
            <div className="relative mx-auto" style={{ width: pageWidthPx, height: pageHeightPx }}>
              <Document file={pdfBlob} loading={null} error={<p className="p-8 text-sm text-muted-foreground">This page couldn't be shown.</p>}>
                <Page
                  pageNumber={pageIndex + 1}
                  width={Math.round(pageWidthPx)}
                  renderTextLayer={false}
                  renderAnnotationLayer={false}
                  className="overflow-hidden rounded-lg shadow-lift"
                />
              </Document>

              <div
                ref={overlayRef}
                className="absolute inset-0"
                style={{ cursor: tool === "image" && !pickedImage ? "default" : "crosshair", touchAction: tool === "edit" || drag ? "none" : "auto" }}
                onPointerDown={onOverlayPointerDown}
                onPointerMove={onOverlayPointerMove}
                onPointerUp={onOverlayPointerUp}
              >
                {/* tables */}
                {(tool === "table" || tool === "tablearea" || tool === "edit") &&
                  tables.map((table, t) => (
                    <div
                      key={`table-${t}`}
                      className={`pointer-events-none absolute rounded-sm border ${tool === "table" ? "border-primary/70" : "border-primary/20"}`}
                      style={{
                        left: table.bbox[0] * scale, top: table.bbox[1] * scale,
                        width: (table.bbox[2] - table.bbox[0]) * scale, height: (table.bbox[3] - table.bbox[1]) * scale,
                      }}
                    >
                      {table.borderless && tool === "table" && (
                        <span className="absolute -top-5 left-0 rounded bg-primary px-1.5 text-[10px] font-bold text-primary-foreground">no borders</span>
                      )}
                    </div>
                  ))}

                {/* selected table row + column bands */}
                {tool === "table" && activeTable && tableSel && (
                  <>
                    <div className="pointer-events-none absolute bg-primary/15" style={{
                      left: activeTable.bbox[0] * scale, width: (activeTable.bbox[2] - activeTable.bbox[0]) * scale,
                      top: activeTable.rows[tableSel.r][0] * scale, height: (activeTable.rows[tableSel.r][1] - activeTable.rows[tableSel.r][0]) * scale,
                    }} />
                    <div className="pointer-events-none absolute bg-accent/20" style={{
                      top: activeTable.bbox[1] * scale, height: (activeTable.bbox[3] - activeTable.bbox[1]) * scale,
                      left: activeTable.cols[tableSel.c][0] * scale, width: (activeTable.cols[tableSel.c][1] - activeTable.cols[tableSel.c][0]) * scale,
                    }} />
                  </>
                )}

                {/* clickable targets */}
                {editable && (tool === "edit" || tool === "table") &&
                  targets
                    .filter((target) => (tool === "table" ? target.kind === "cell" : true))
                    .map((target) => (
                      <button
                        key={target.id}
                        type="button"
                        disabled={busy}
                        aria-label={target.text ? `Edit “${target.text}”` : "Edit empty cell"}
                        onMouseEnter={() => setHoverId(target.id)}
                        onMouseLeave={() => setHoverId(null)}
                        onClick={() => tool === "table" && setTableSel({ table: target.table, r: target.r, c: target.c })}
                        className={`absolute rounded-[3px] transition-colors ${
                          hoverId === target.id
                            ? "bg-primary/15 outline outline-1 outline-primary/60"
                            : target.kind === "cell" && !target.hasText
                              ? "outline-dashed outline-1 outline-primary/25"
                              : "hover:bg-primary/10"
                        }`}
                        style={{
                          left: target.rect[0] * scale - 1, top: target.rect[1] * scale - 1,
                          width: (target.rect[2] - target.rect[0]) * scale + 2, height: (target.rect[3] - target.rect[1]) * scale + 2,
                        }}
                      />
                    ))}

                {/* drag box */}
                {drag && (
                  <div className={`pointer-events-none absolute border-2 ${dragPurpose === "erase" ? "border-destructive bg-destructive/10" : "border-primary bg-primary/10"}`}
                    style={{
                      left: Math.min(drag.x0, drag.x1) * scale, top: Math.min(drag.y0, drag.y1) * scale,
                      width: Math.abs(drag.x1 - drag.x0) * scale, height: Math.abs(drag.y1 - drag.y0) * scale,
                    }} />
                )}

                {/* current selection */}
                {selectionPx && (
                  <div className="pointer-events-none absolute rounded-[3px] border-2 border-primary bg-primary/10"
                    style={{ left: selectionPx.left - 1, top: selectionPx.top - 1, width: selectionPx.width + 2, height: selectionPx.height + 2 }} />
                )}

                {selection && (
                  <TextPopover
                    value={{ text: selection.text, kind: selection.kind, style: selection.editorStyle, canParagraph: selection.canParagraph, paragraphLines: selection.paragraphLines }}
                    busy={busy}
                    narrow={narrow}
                    anchor={popoverAnchor}
                    onApply={applyText}
                    onClear={clearSelectionText}
                    onCancel={clearInteraction}
                    onParagraph={() => {
                      const block = paragraphTarget(currentAnalysis, selection.block);
                      if (block) selectTarget(block);
                    }}
                  />
                )}

                {erasePending && (
                  <div
                    className={`${narrow ? "fixed inset-x-2 bottom-2 z-40" : "absolute z-30"} flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-3 shadow-lift`}
                    style={narrow ? undefined : { left: Math.max(4, erasePending[0] * scale), top: erasePending[3] * scale + 8 }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <button className="primary-button" disabled={busy} onClick={() => runOps([{ op: "clear_text", page: pageIndex, rect: erasePending, mode: "text" }])}>Erase text</button>
                    <button className="tool-card" disabled={busy} onClick={() => runOps([{ op: "clear_text", page: pageIndex, rect: erasePending, mode: "everything" }])}>Erase everything</button>
                    <button className="tool-card" onClick={clearInteraction}>Cancel</button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex h-64 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading your document…
            </div>
          )}

          {busy && page && (
            <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-ink-foreground shadow-lift">
              <Loader2 className="size-4 animate-spin" /> Working…
            </div>
          )}
        </div>

        <input ref={imageInputRef} type="file" accept="image/*" hidden onChange={onPickImage} />
      </div>
    </AppShell>
  );
}
