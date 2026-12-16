"use client";

// Watermark editor.
//
// Backend contract is unchanged: one POST multipart to /edit/watermark per
// watermark (text|image, color, x, y, rotation, font_size, optional page),
// chaining each result into the next request. The difference is the surface:
// a full-screen editor, like the PDF editor, instead of a long form.

import { useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Image as ImageIcon,
  Loader2,
  Minus,
  Plus,
  RotateCw,
  Sliders,
  Trash2,
  Type,
} from "lucide-react";
import UploadBox from "./UploadBox";
import { AppShell, PageHeader } from "./AppShell";
import { apiUrl } from "@/lib/api";
import { usePendingFiles } from "@/context/FileContext";
import ZoomStage from "./ZoomStage";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

const MIN_W = 60;
const MIN_H = 30;
const MAX_W = 500;
const MAX_H = 250;
const DEFAULT_ROTATION_DEG = 45;
const STARTING_FONT_SIZE = 36;
const APPROX_CHAR_WIDTH_FACTOR = 0.55;
const FONT_SIZE_MIN = 20;
const FONT_SIZE_MAX = 200;
const BASE_PAGE_WIDTH = 700;

const WATERMARK_COLORS = [
  { label: "Gray", value: "#808080" },
  { label: "Black", value: "#111827" },
  { label: "Red", value: "#b91c1c" },
  { label: "Blue", value: "#1434a4" },
  { label: "Green", value: "#1c6e5c" },
];

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function newId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : String(Date.now()) + Math.random();
}

function textBoxSize(text) {
  const safe = (text || "WATERMARK").trim() || "WATERMARK";
  return {
    widthPoints: clamp(
      safe.length * STARTING_FONT_SIZE * APPROX_CHAR_WIDTH_FACTOR + 40,
      MIN_W,
      MAX_W,
    ),
    heightPoints: clamp(STARTING_FONT_SIZE * 1.6, MIN_H, MAX_H),
  };
}

function imageBoxSize(natural) {
  if (!natural?.width || !natural?.height) return { widthPoints: 160, heightPoints: 160 };
  const aspect = natural.width / natural.height;
  const widthPoints = clamp(160, MIN_W, MAX_W);
  return { widthPoints, heightPoints: clamp(widthPoints / aspect, MIN_H, MAX_H) };
}

export default function WatermarkPdfTool() {
  const { pendingFiles, setPendingFiles, setResult } = usePendingFiles();
  const router = useRouter();

  const file = pendingFiles?.[0];

  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageSize, setPageSize] = useState(null);
  const [pixelsPerPoint, setPixelsPerPoint] = useState(null);
  const [zoom, setZoom] = useState(1);

  // Every watermark on the document lives here and stays editable.
  const [items, setItems] = useState([]);
  const [selectedId, setSelectedId] = useState(null);

  // The "set it up first" step: type the text or pick the image and choose
  // its colour / pages BEFORE the placement editor takes over.
  const [setup, setSetup] = useState(null);

  const [isMobile, setIsMobile] = useState(false);
  const [showPanel, setShowPanel] = useState(true);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(null);

  const stageRef = useRef(null);
  const pageWrapRef = useRef(null);
  const dragRef = useRef(null);
  const imagePickerRef = useRef(null);

  // Zoom + scrolling live in <ZoomStage/> (shared with the PDF & Sign editors).

  useEffect(() => {
    const update = () => setIsMobile(window.innerWidth < 900);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  useEffect(() => {
    if (!status) return undefined;
    const timer = setTimeout(() => setStatus(null), 4000);
    return () => clearTimeout(timer);
  }, [status]);

  useEffect(() => {
    if (isMobile) setShowPanel(false);
  }, [isMobile]);

  // Track how many screen pixels one PDF point takes, for placement maths.
  useEffect(() => {
    if (!pageSize) return undefined;
    const pageElement = pageWrapRef.current?.querySelector(".react-pdf__Page");
    if (!pageElement) return undefined;

    const measure = () => {
      const rect = pageElement.getBoundingClientRect();
      if (rect.width > 0) setPixelsPerPoint(rect.width / pageSize.width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pageElement);
    return () => observer.disconnect();
  }, [pageSize, pageNumber, zoom]);

  const selected = useMemo(
    () => items.find((item) => item.id === selectedId) || null,
    [items, selectedId],
  );
  const pageItems = items.filter((item) => item.scope === "all" || item.pageNumber === pageNumber);

  function patchSelected(patch) {
    if (!selectedId) return;
    setItems((current) =>
      current.map((item) => (item.id === selectedId ? { ...item, ...patch } : item)),
    );
  }

  function patchPlacement(id, placement) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, placement } : item)));
  }

  function handleFilesSelected(files) {
    setPendingFiles(files);
    setItems([]);
    setSelectedId(null);
    setNumPages(0);
    setPageNumber(1);
    setPageSize(null);
    setZoom(1);
    setStatus(null);
  }

  /* ---------------- step 1: set the watermark up ---------------- */

  function openTextSetup() {
    setSetup({
      type: "text",
      text: "CONFIDENTIAL",
      color: WATERMARK_COLORS[0].value,
      useOriginalColor: true,
      scope: "all",
      rotationDeg: DEFAULT_ROTATION_DEG,
    });
  }

  function handleImageChosen(event) {
    const image = event.target.files?.[0];
    event.target.value = "";
    if (!image) return;

    const url = URL.createObjectURL(image);
    const probe = new Image();
    probe.onload = () => {
      setSetup({
        type: "image",
        text: "",
        color: WATERMARK_COLORS[0].value,
        useOriginalColor: true,
        scope: "all",
        rotationDeg: 0,
        imageFile: image,
        imageUrl: url,
        natural: { width: probe.naturalWidth, height: probe.naturalHeight },
      });
    };
    probe.src = url;
  }

  function cancelSetup() {
    if (setup?.imageUrl) URL.revokeObjectURL(setup.imageUrl);
    setSetup(null);
  }

  /* Turn the finished setup into a placeable watermark on the page. */
  function commitSetup() {
    if (!setup) return;
    if (setup.type === "text" && !setup.text.trim()) {
      setStatus({ type: "error", message: "Type the watermark text first." });
      return;
    }

    const size = setup.type === "image" ? imageBoxSize(setup.natural) : textBoxSize(setup.text);

    const item = {
      id: newId(),
      type: setup.type,
      text: setup.text,
      color: setup.color,
      useOriginalColor: setup.useOriginalColor,
      imageFile: setup.imageFile,
      imageUrl: setup.imageUrl,
      scope: setup.scope,
      pageNumber,
      placement: {
        xPoints: pageSize ? pageSize.width / 2 - size.widthPoints / 2 : 80,
        yPoints: pageSize ? pageSize.height / 2 - size.heightPoints / 2 : 80,
        ...size,
        rotationDeg: setup.rotationDeg,
      },
    };

    setItems((current) => [...current, item]);
    setSelectedId(item.id);
    setSetup(null);
    setShowPanel(!isMobile);
  }

  function duplicateSelected() {
    if (!selected) return;
    const copy = {
      ...selected,
      id: newId(),
      pageNumber,
      placement: {
        ...selected.placement,
        xPoints: selected.placement.xPoints + 20,
        yPoints: selected.placement.yPoints + 20,
      },
    };
    setItems((current) => [...current, copy]);
    setSelectedId(copy.id);
  }

  function removeSelected() {
    if (!selected) return;
    if (selected.imageUrl) URL.revokeObjectURL(selected.imageUrl);
    setItems((current) => current.filter((item) => item.id !== selected.id));
    setSelectedId(null);
  }

  /* ---------------- dragging: move, resize, rotate ---------------- */

  function beginDrag(mode, item) {
    return function onPointerDown(event) {
      event.preventDefault();
      event.stopPropagation();
      if (!pixelsPerPoint) return;

      const pageElement = pageWrapRef.current?.querySelector(".react-pdf__Page");
      if (!pageElement) return;
      const rect = pageElement.getBoundingClientRect();

      setSelectedId(item.id);
      dragRef.current = {
        mode,
        id: item.id,
        startClientX: event.clientX,
        startClientY: event.clientY,
        start: item.placement,
        centerClientX:
          rect.left + (item.placement.xPoints + item.placement.widthPoints / 2) * pixelsPerPoint,
        centerClientY:
          rect.top + (item.placement.yPoints + item.placement.heightPoints / 2) * pixelsPerPoint,
        startAngleRad: Math.atan2(
          event.clientY -
            (rect.top +
              (item.placement.yPoints + item.placement.heightPoints / 2) * pixelsPerPoint),
          event.clientX -
            (rect.left +
              (item.placement.xPoints + item.placement.widthPoints / 2) * pixelsPerPoint),
        ),
      };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    };
  }

  function onDragMove(event) {
    const drag = dragRef.current;
    if (!drag || !pixelsPerPoint) return;
    event.preventDefault();

    const perPixel = 1 / pixelsPerPoint;
    const dx = (event.clientX - drag.startClientX) * perPixel;
    const dy = (event.clientY - drag.startClientY) * perPixel;

    if (drag.mode === "move") {
      patchPlacement(drag.id, {
        ...drag.start,
        xPoints: drag.start.xPoints + dx,
        yPoints: drag.start.yPoints + dy,
      });
    } else if (drag.mode === "resize") {
      patchPlacement(drag.id, {
        ...drag.start,
        widthPoints: Math.max(MIN_W, drag.start.widthPoints + dx),
        heightPoints: Math.max(MIN_H, drag.start.heightPoints + dy),
      });
    } else if (drag.mode === "rotate") {
      const angle = Math.atan2(
        event.clientY - drag.centerClientY,
        event.clientX - drag.centerClientX,
      );
      patchPlacement(drag.id, {
        ...drag.start,
        rotationDeg: drag.start.rotationDeg + (angle - drag.startAngleRad) * (180 / Math.PI),
      });
    }
  }

  function endDrag() {
    dragRef.current = null;
  }

  /* ---------------- apply ---------------- */

  function appendFields(formData, item) {
    formData.append("type", item.type);
    if (item.type === "image") {
      formData.append("image", item.imageFile, item.imageFile?.name || "watermark-image.png");
      formData.append("use_original_color", String(Boolean(item.useOriginalColor)));
      if (!item.useOriginalColor) formData.append("color", item.color);
    } else {
      formData.append("text", item.text);
      formData.append("color", item.color);
    }

    formData.append("x", String(item.placement.xPoints));
    formData.append("y", String(item.placement.yPoints));
    formData.append("rotation", String(item.placement.rotationDeg));
    formData.append(
      "font_size",
      String(Math.round(clamp(item.placement.heightPoints * 0.6, FONT_SIZE_MIN, FONT_SIZE_MAX))),
    );

    if (item.scope === "page") formData.append("page", String(item.pageNumber - 1));
  }

  async function handleApply() {
    if (!file) return;
    if (items.length === 0) {
      setStatus({ type: "error", message: "Add at least one watermark first." });
      return;
    }

    setLoading(true);
    setStatus(null);

    try {
      let current = file;
      for (const item of items) {
        const formData = new FormData();
        formData.append("file", current, "document.pdf");
        appendFields(formData, item);

        const response = await fetch(apiUrl("/edit/watermark"), {
          method: "POST",
          body: formData,
        });
        if (!response.ok) {
          let message = "Could not add the watermark.";
          try {
            const data = await response.json();
            if (data.detail) message = data.detail;
          } catch {
            /* keep default */
          }
          throw new Error(message);
        }
        current = await response.blob();
      }

      setResult({
        blob: current,
        url: window.URL.createObjectURL(current),
        filename: `${(file.name || "document.pdf").replace(/\.[^.]+$/, "")}-watermarked.pdf`,
        contentType: "application/pdf",
        toolLabel: "Add watermark",
      });
      router.push("/preview");
    } catch (error) {
      console.error("Watermark PDF error:", error);
      setStatus({ type: "error", message: error?.message || "Something went wrong." });
    } finally {
      setLoading(false);
    }
  }

  /* ---------------- pre-upload screen ---------------- */

  if (!file) {
    return (
      <AppShell>
        <div className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6">
          <PageHeader
            eyebrow="Watermark"
            title="Stamp a watermark exactly where you want it"
            description="Upload a PDF, then place text or an image watermark on the page, drag it, resize it, spin it, and add as many as you need."
          />
          <div className="mt-8">
            <UploadBox
              accept="application/pdf"
              hint="PDF files only"
              multiple={false}
              onFilesSelected={handleFilesSelected}
            />
          </div>
          {status && <p className={`status-message ${status.type}`}>{status.message}</p>}
        </div>
      </AppShell>
    );
  }

  const pageWidth = Math.round(BASE_PAGE_WIDTH * zoom);

  return (
    <div className="fixed inset-0 z-[1000] flex flex-col bg-canvas text-foreground">
      {/* Top bar */}
      <header className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-border bg-card/95 px-3 py-2.5 shadow-soft backdrop-blur sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            aria-label="Close editor"
            onClick={() => router.push("/")}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <p className="truncate font-display text-sm font-bold sm:max-w-xs">{file.name}</p>
            <p className="text-[11px] text-muted-foreground">
              {items.length === 0
                ? "No watermark yet"
                : `${items.length} watermark${items.length > 1 ? "s" : ""} placed`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {selected && (
            <>
              <RailIconButton label="Duplicate" icon={Copy} onClick={duplicateSelected} />
              <RailIconButton label="Delete" icon={Trash2} onClick={removeSelected} />
              <div className="mx-1 hidden h-6 w-px bg-border sm:block" />
            </>
          )}
          <button
            type="button"
            onClick={handleApply}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-bold text-primary-foreground shadow-soft transition-opacity hover:opacity-90 disabled:opacity-60 sm:px-6"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {loading ? "Applying…" : "Save PDF"}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Desktop rail */}
        {!isMobile && (
          <nav className="flex w-[92px] flex-shrink-0 flex-col gap-1.5 border-r border-border bg-card/70 p-3">
            <ToolTile label="Text" icon={Type} onClick={openTextSetup} />
            <ToolTile
              label="Image"
              icon={ImageIcon}
              onClick={() => imagePickerRef.current?.click()}
            />
            <ToolTile
              label="Settings"
              icon={Sliders}
              active={showPanel}
              onClick={() => setShowPanel((open) => !open)}
            />
            <p className="mt-3 rounded-xl bg-secondary/70 p-2 text-[11px] leading-snug text-muted-foreground">
              Drag to move, corner to resize, top corner to spin.
            </p>
          </nav>
        )}

        {/* Stage: same padded, freely scrollable viewport as the other editors */}
        <ZoomStage stageRef={stageRef} contentRef={pageWrapRef} setScale={setZoom}>
          <Document
            file={file}
            onLoadSuccess={({ numPages: total }) => {
              setNumPages(total);
              setPageNumber(1);
            }}
            onLoadError={() => setStatus({ type: "error", message: "Could not open this PDF." })}
            loading={
              <div className="flex h-96 w-72 items-center justify-center rounded-sm bg-white text-sm text-muted-foreground shadow-lift">
                Loading PDF…
              </div>
            }
          >
            <div className="relative w-fit rounded-sm bg-white shadow-lift ring-1 ring-border">
              <Page
                pageNumber={pageNumber}
                width={pageWidth}
                onLoadSuccess={(page) =>
                  setPageSize({ width: page.originalWidth, height: page.originalHeight })
                }
                renderTextLayer={false}
                renderAnnotationLayer={false}
              />

              {pixelsPerPoint &&
                pageItems.map((item) => {
                  const isActive = item.id === selectedId;
                  return (
                    <div
                      key={item.id}
                      onPointerDown={beginDrag("move", item)}
                      onPointerMove={onDragMove}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                      style={{
                        position: "absolute",
                        left: item.placement.xPoints * pixelsPerPoint,
                        top: item.placement.yPoints * pixelsPerPoint,
                        width: item.placement.widthPoints * pixelsPerPoint,
                        height: item.placement.heightPoints * pixelsPerPoint,
                        transform: `rotate(${item.placement.rotationDeg}deg)`,
                        transformOrigin: "center center",
                        touchAction: "none",
                      }}
                      className={`flex cursor-grab items-center justify-center overflow-hidden rounded-sm ${
                        isActive
                          ? "border-2 border-dashed border-primary bg-primary/5"
                          : "border border-transparent"
                      }`}
                    >
                      {item.type === "image" ? (
                        <>
                          <img
                            src={item.imageUrl}
                            alt=""
                            className="pointer-events-none max-h-full max-w-full"
                            style={{
                              opacity: 0.7,
                              filter: item.useOriginalColor ? "none" : "grayscale(1)",
                            }}
                          />
                          {!item.useOriginalColor && (
                            <span
                              className="pointer-events-none absolute inset-0"
                              style={{
                                background: item.color,
                                opacity: 0.7,
                                mixBlendMode: "color",
                              }}
                            />
                          )}
                        </>
                      ) : (
                        <span
                          className="pointer-events-none select-none font-bold"
                          style={{
                            color: item.color,
                            opacity: 0.55,
                            whiteSpace: "nowrap",
                            fontSize: Math.max(
                              10,
                              Math.min(
                                item.placement.heightPoints * pixelsPerPoint * 0.5,
                                ((item.placement.widthPoints * pixelsPerPoint) /
                                  Math.max(1, (item.text || "WATERMARK").length)) *
                                  1.6,
                              ),
                            ),
                          }}
                        >
                          {item.text || "WATERMARK"}
                        </span>
                      )}

                      {isActive && (
                        <>
                          <Handle
                            position="bottom"
                            title="Drag to resize"
                            onPointerDown={beginDrag("resize", item)}
                            onPointerMove={onDragMove}
                            onPointerUp={endDrag}
                          />
                          <Handle
                            position="top"
                            title="Drag to spin"
                            rotate
                            onPointerDown={beginDrag("rotate", item)}
                            onPointerMove={onDragMove}
                            onPointerUp={endDrag}
                          />
                        </>
                      )}
                    </div>
                  );
                })}
            </div>
          </Document>
        </ZoomStage>

        {/* Page + zoom pill */}
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-30 flex justify-center sm:bottom-6">
          <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-card/95 px-2 py-1.5 shadow-lift backdrop-blur">
            {numPages > 1 && (
              <>
                <PillButton
                  label="Previous page"
                  icon={ChevronLeft}
                  disabled={pageNumber <= 1}
                  onClick={() => setPageNumber((p) => p - 1)}
                />
                <span className="min-w-[58px] text-center text-xs font-semibold">
                  {pageNumber} / {numPages}
                </span>
                <PillButton
                  label="Next page"
                  icon={ChevronRight}
                  disabled={pageNumber >= numPages}
                  onClick={() => setPageNumber((p) => p + 1)}
                />
                <span className="mx-1 h-5 w-px bg-border" />
              </>
            )}
            <PillButton
              label="Zoom out"
              icon={Minus}
              onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)))}
            />
            <span className="min-w-[46px] text-center text-xs font-semibold">
              {Math.round(zoom * 100)}%
            </span>
            <PillButton
              label="Zoom in"
              icon={Plus}
              onClick={() => setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)))}
            />
          </div>
        </div>

        {/* Settings panel */}
        {showPanel && !isMobile && (
          <aside className="w-[19rem] flex-shrink-0 overflow-auto border-l border-border bg-card/80 p-4">
            <SettingsPanel
              selected={selected}
              onChange={patchSelected}
              onRotate={() =>
                patchSelected({
                  placement: {
                    ...selected.placement,
                    rotationDeg: selected.placement.rotationDeg + 15,
                  },
                })
              }
              pageNumber={pageNumber}
            />
          </aside>
        )}
      </div>

      {/* Mobile settings sheet */}
      {showPanel && isMobile && (
        <div className="fixed inset-x-0 bottom-0 z-[1100] max-h-[62vh] overflow-auto rounded-t-3xl border-t border-border bg-card p-4 shadow-lift">
          <div className="mb-3 flex items-center justify-between">
            <p className="font-display text-sm font-bold">Watermark settings</p>
            <button
              type="button"
              className="rounded-full border border-border px-3 py-1 text-xs font-semibold"
              onClick={() => setShowPanel(false)}
            >
              Done
            </button>
          </div>
          <SettingsPanel
            selected={selected}
            onChange={patchSelected}
            onRotate={() =>
              patchSelected({
                placement: {
                  ...selected.placement,
                  rotationDeg: selected.placement.rotationDeg + 15,
                },
              })
            }
            pageNumber={pageNumber}
          />
        </div>
      )}

      {/* Mobile dock */}
      {isMobile && !showPanel && (
        <nav className="flex flex-shrink-0 items-center justify-around border-t border-border bg-card px-2 pb-4 pt-2 shadow-lift">
          <DockButton label="Text" icon={Type} onClick={openTextSetup} />
          <DockButton
            label="Image"
            icon={ImageIcon}
            onClick={() => imagePickerRef.current?.click()}
          />
          <DockButton label="Settings" icon={Sliders} onClick={() => setShowPanel(true)} />
        </nav>
      )}

      <input
        ref={imagePickerRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleImageChosen}
      />

      {/* Step 1 — set the watermark up before placing it */}
      {setup && (
        <div className="fixed inset-0 z-[1200] flex items-end justify-center bg-foreground/40 p-0 backdrop-blur-sm sm:items-center sm:p-6">
          <div className="w-full max-w-md rounded-t-3xl border border-border bg-card p-6 shadow-lift sm:rounded-3xl">
            <h2 className="font-display text-xl font-extrabold">
              {setup.type === "image" ? "Set up your image watermark" : "Set up your watermark"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Choose the words, colour and pages. Next you place it on the page.
            </p>

            {setup.type === "text" ? (
              <div className="field mt-5 mb-0">
                <label htmlFor="wm-setup-text">Watermark text</label>
                <input
                  id="wm-setup-text"
                  value={setup.text}
                  onChange={(event) => setSetup({ ...setup, text: event.target.value })}
                  placeholder="e.g. CONFIDENTIAL"
                />
              </div>
            ) : (
              <div className="mt-5 flex items-center gap-3">
                <img
                  src={setup.imageUrl}
                  alt=""
                  className="h-16 w-16 rounded-xl border border-border object-contain"
                />
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input
                    type="checkbox"
                    checked={setup.useOriginalColor}
                    onChange={(event) =>
                      setSetup({ ...setup, useOriginalColor: event.target.checked })
                    }
                  />
                  Keep the image's own colours
                </label>
              </div>
            )}

            {(setup.type === "text" || !setup.useOriginalColor) && (
              <div className="mt-4">
                <p className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
                  Colour
                </p>
                <div className="flex items-center gap-2">
                  {WATERMARK_COLORS.map((color) => (
                    <button
                      key={color.value}
                      type="button"
                      title={color.label}
                      onClick={() => setSetup({ ...setup, color: color.value })}
                      style={{ background: color.value }}
                      className={`h-7 w-7 rounded-full ${
                        setup.color === color.value
                          ? "ring-2 ring-primary ring-offset-2"
                          : "ring-1 ring-border"
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4">
              <p className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
                Pages
              </p>
              <div className="flex gap-2">
                {[
                  { value: "all", label: "All pages" },
                  { value: "page", label: `This page (${pageNumber})` },
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setSetup({ ...setup, scope: option.value })}
                    className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold ${
                      setup.scope === option.value
                        ? "border-primary bg-primary-soft text-primary"
                        : "border-border"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <p className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
                Starting tilt
              </p>
              <div className="flex gap-2">
                {[0, 30, 45, 90].map((angle) => (
                  <button
                    key={angle}
                    type="button"
                    onClick={() => setSetup({ ...setup, rotationDeg: angle })}
                    className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold ${
                      setup.rotationDeg === angle
                        ? "border-primary bg-primary-soft text-primary"
                        : "border-border"
                    }`}
                  >
                    {angle}°
                  </button>
                ))}
              </div>
            </div>

            <button type="button" className="primary-button mt-6 w-full" onClick={commitSetup}>
              Continue to place it
            </button>
            <button
              type="button"
              className="tool-card mt-3 w-full justify-center"
              onClick={cancelSetup}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {status && (
        <div className="pointer-events-none fixed inset-x-0 top-20 z-40 flex justify-center px-4">
          <p
            className={`pointer-events-auto rounded-full px-4 py-2 text-sm font-semibold shadow-lift ${
              status.type === "error"
                ? "bg-destructive text-destructive-foreground"
                : "bg-primary text-primary-foreground"
            }`}
          >
            {status.message}
          </p>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Small pieces
 * ------------------------------------------------------------------ */

function SettingsPanel({ selected, onChange, onRotate, pageNumber }) {
  if (!selected) {
    return (
      <p className="rounded-2xl bg-secondary/70 p-3 text-sm text-muted-foreground">
        Add a text or image watermark, then tap it to change its words, colour and pages.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {selected.type === "text" ? (
        <div className="field mb-0">
          <label htmlFor="wm-text">Watermark text</label>
          <input
            id="wm-text"
            value={selected.text}
            onChange={(event) => onChange({ text: event.target.value })}
            placeholder="e.g. CONFIDENTIAL"
          />
        </div>
      ) : (
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={selected.useOriginalColor}
            onChange={(event) => onChange({ useOriginalColor: event.target.checked })}
          />
          Keep the image's own colours
        </label>
      )}

      {(selected.type === "text" || !selected.useOriginalColor) && (
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
            Colour
          </p>
          <div className="flex items-center gap-2">
            {WATERMARK_COLORS.map((color) => (
              <button
                key={color.value}
                type="button"
                title={color.label}
                onClick={() => onChange({ color: color.value })}
                style={{ background: color.value }}
                className={`h-7 w-7 rounded-full ${
                  selected.color === color.value
                    ? "ring-2 ring-primary ring-offset-2"
                    : "ring-1 ring-border"
                }`}
              />
            ))}
            <input
              type="color"
              aria-label="Custom colour"
              value={selected.color}
              onChange={(event) => onChange({ color: event.target.value })}
              className="h-7 w-9 rounded-md border border-border bg-transparent p-0"
            />
          </div>
        </div>
      )}

      <div>
        <p className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
          Apply to
        </p>
        <div className="flex gap-2">
          {[
            ["all", "All pages"],
            ["page", `This page (${pageNumber})`],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => onChange({ scope: value, pageNumber })}
              className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold ${
                selected.scope === value
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border text-muted-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        onClick={onRotate}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-semibold hover:bg-secondary"
      >
        <RotateCw className="h-4 w-4" /> Spin 15°
      </button>
    </div>
  );
}

function Handle({ position, rotate, title, ...handlers }) {
  return (
    <div
      title={title}
      {...handlers}
      style={{ touchAction: "none" }}
      className={`absolute -right-3 ${
        position === "top" ? "-top-3" : "-bottom-3"
      } flex h-6 w-6 items-center justify-center rounded-full border-2 border-card bg-primary text-[11px] font-bold text-primary-foreground shadow-soft`}
    >
      {rotate ? "↻" : "↘"}
    </div>
  );
}

function ToolTile({ label, icon: Icon, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-center gap-1 rounded-xl px-2 py-3 text-[11px] font-bold transition-colors ${
        active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-secondary"
      }`}
    >
      <Icon className="h-5 w-5" />
      {label}
    </button>
  );
}

function DockButton({ label, icon: Icon, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-1 flex-col items-center gap-1 py-1 text-[11px] font-bold text-muted-foreground"
    >
      <Icon className="h-5 w-5" />
      {label}
    </button>
  );
}

function PillButton({ label, icon: Icon, disabled, onClick }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

function RailIconButton({ label, icon: Icon, onClick }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}
