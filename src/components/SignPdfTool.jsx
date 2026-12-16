"use client";

import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import Navbar from "./Navbar";
import UploadBox from "./UploadBox";
import { apiUrl } from "@/lib/api";
import { useRouter } from "next/navigation";
import { usePendingFiles } from "@/context/FileContext";
import ZoomStage from "./ZoomStage";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

const DEFAULT_SIGNATURE_WIDTH_POINTS = 120;
const DEFAULT_SIGNATURE_HEIGHT_POINTS = 50;
const MIN_SIGNATURE_WIDTH_POINTS = 30;
const MIN_SIGNATURE_HEIGHT_POINTS = 15;

// Pixels-per-point used when baking the final signature image. Higher
// means a sharper signature in the downloaded PDF.
const RENDER_SCALE = 4;

const BASE_PAGE_WIDTH = 700;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;

const PEN_COLORS = [
  { label: "Black", value: "#111827" },
  { label: "Blue (biro)", value: "#1434a4" },
  { label: "Red pen", value: "#b91c1c" },
];

/*
 * PDF.js worker
 *
 * Resolved from the pdfjs-dist package that ships alongside react-pdf,
 * bundled by Next.js and served from our own origin. This avoids
 * depending on a third-party CDN (cdnjs) having already mirrored
 * whatever pdfjs-dist version happens to be installed, and avoids
 * failures on slow/flaky connections fetching from an external host.
 * Set once at module scope rather than on every render.
 *
 * This module is only ever loaded client-side (see app/tool/sign-pdf/page.js,
 * which imports this component via next/dynamic with ssr: false), so it's
 * safe for pdfjs-dist to touch browser-only APIs like DOMMatrix here.
 */
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

export default function SignPdfTool() {
  const { pendingFiles, setPendingFiles, setResult } = usePendingFiles();
  const router = useRouter();

  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageSize, setPageSize] = useState(null);
  const [pixelsPerPoint, setPixelsPerPoint] = useState(null);
  const [zoom, setZoom] = useState(1);

  // placement: { xPoints, yPoints, widthPoints, heightPoints, rotationDeg }
  const [placement, setPlacement] = useState(null);

  // Multiple saved signatures, e.g. one per page that needs a signature.
  // Each: { id, pageNumber, xPoints, yPoints, widthPoints, heightPoints,
  //         rotationDeg, signatureDataUrl }
  const [savedPlacements, setSavedPlacements] = useState([]);

  const [hasSignature, setHasSignature] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [signaturePreview, setSignaturePreview] = useState(null);
  const [penColor, setPenColor] = useState(PEN_COLORS[0].value);
  const [typedName, setTypedName] = useState("");
  const [typedFont, setTypedFont] = useState("'Brush Script MT', 'Segoe Script', cursive");

  // Two steps: make the signature first, then open the placement editor.
  const [step, setStep] = useState("sign");
  const [loading, setLoading] = useState(false);

  const [status, setStatus] = useState(null);

  const signatureCanvasRef = useRef(null);
  const pdfContainerRef = useRef(null);
  const dragRef = useRef(null);

  const file = pendingFiles?.[0];

  // Zoom + scrolling live in <ZoomStage/> (shared with the PDF & Watermark editors).

  /*
   * Keep pixelsPerPoint in sync with however large the PDF page is
   * actually rendered on screen right now — this changes whenever the
   * page loads, the page number changes, or the zoom level changes.
   * A ResizeObserver catches all of these without us tracking each
   * cause separately.
   */
  useEffect(() => {
    if (!pageSize) return undefined;

    const container = pdfContainerRef.current;

    if (!container) return undefined;

    const pageElement = container.querySelector(".react-pdf__Page");

    if (!pageElement) return undefined;

    function updateScale() {
      const rect = pageElement.getBoundingClientRect();

      if (rect.width > 0) {
        setPixelsPerPoint(rect.width / pageSize.width);
      }
    }

    updateScale();

    const observer = new ResizeObserver(updateScale);
    observer.observe(pageElement);

    return () => {
      observer.disconnect();
    };
  }, [pageSize, pageNumber, zoom]);

  /*
   * PDF loaded successfully
   */
  function handlePdfLoadSuccess({ numPages }) {
    setNumPages(numPages);
    setPageNumber(1);
    setPlacement(null);
    setPageSize(null);
    setZoom(1);

    setStatus(null);
  }

  /*
   * PDF failed to load
   */
  function handlePdfLoadError(error) {
    console.error("PDF loading error:", error);

    setStatus({
      type: "error",
      message: "Could not open this PDF. Please make sure the file is a valid PDF.",
    });
  }

  /*
   * PDF page rendered — capture its real dimensions in PDF points
   * (not on-screen pixels), so we can convert clicks accurately.
   */
  function handlePageLoadSuccess(page) {
    setPageSize({
      width: page.originalWidth,
      height: page.originalHeight,
    });
  }

  /*
   * File selected
   */
  function handleFilesSelected(files) {
    setPendingFiles(files);

    setNumPages(0);
    setPageNumber(1);
    setPlacement(null);
    setSavedPlacements([]);
    setPageSize(null);
    setZoom(1);
    setHasSignature(false);
    setStep("sign");
    setStatus(null);

    clearSignatureCanvas();
  }

  /*
   * Zoom controls
   */
  function adjustZoom(delta) {
    setZoom((current) => {
      const next = Math.round((current + delta) * 100) / 100;
      return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    });
  }

  function resetZoom() {
    setZoom(1);
  }

  /*
   * Change page — clear placement since coordinates are page-specific.
   */
  function goToPage(nextPageNumber) {
    setPageNumber(nextPageNumber);
    setPlacement(null);
  }

  /*
   * Get signature drawing position
   */
  function getPointerPosition(event) {
    const canvas = signatureCanvasRef.current;

    if (!canvas) {
      return {
        x: 0,
        y: 0,
      };
    }

    const rect = canvas.getBoundingClientRect();

    const point = event.touches?.[0] || event;

    return {
      x: point.clientX - rect.left,

      y: point.clientY - rect.top,
    };
  }

  /*
   * Start drawing signature
   */
  function startDrawing(event) {
    event.preventDefault();

    const canvas = signatureCanvasRef.current;

    if (!canvas) return;

    const context = canvas.getContext("2d");

    const { x, y } = getPointerPosition(event);

    context.beginPath();

    context.moveTo(x, y);

    setDrawing(true);
  }

  /*
   * Draw signature
   */
  function draw(event) {
    event.preventDefault();

    if (!drawing) return;

    const canvas = signatureCanvasRef.current;

    if (!canvas) return;

    const context = canvas.getContext("2d");

    const { x, y } = getPointerPosition(event);

    context.lineTo(x, y);

    context.strokeStyle = penColor;

    context.lineWidth = 2.5;

    context.lineCap = "round";

    context.lineJoin = "round";

    context.stroke();

    setHasSignature(true);
  }

  /*
   * Stop drawing
   */
  function stopDrawing(event) {
    event.preventDefault();

    setDrawing(false);

    const canvas = signatureCanvasRef.current;

    if (canvas) {
      setSignaturePreview(canvas.toDataURL("image/png"));
    }
  }

  /*
   * Turn a typed name into the signature image (keeps drawing available too).
   */
  function applyTypedSignature() {
    const canvas = signatureCanvasRef.current;
    if (!canvas || !typedName.trim()) return;
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = penColor;
    context.textAlign = "center";
    context.textBaseline = "middle";
    let size = 96;
    do {
      context.font = `${size}px ${typedFont}`;
      size -= 4;
    } while (size > 20 && context.measureText(typedName).width > canvas.width - 40);
    context.fillText(typedName, canvas.width / 2, canvas.height / 2);
    setHasSignature(true);
    setSignaturePreview(canvas.toDataURL("image/png"));
  }

  /*
   * Clear signature
   */
  function clearSignatureCanvas() {
    const canvas = signatureCanvasRef.current;

    if (!canvas) return;

    const context = canvas.getContext("2d");

    context.clearRect(0, 0, canvas.width, canvas.height);

    setHasSignature(false);
    setSignaturePreview(null);
  }

  /*
   * User taps the PDF to place (or move) the signature box.
   *
   * The PDF preview is rendered at a variable on-screen width (it can
   * be zoomed), which almost never matches the PDF's real page size in
   * points (e.g. a US Letter page is 612pt wide). The backend places
   * the signature using raw PDF point coordinates, so a click position
   * measured in on-screen pixels has to be converted into that same
   * point-space first — otherwise the signature lands outside the
   * actual page.
   *
   * Clicking again after a box already exists moves it to the new spot
   * while keeping its current size and rotation. Clicks that originate
   * on the box itself (to drag/resize/rotate it) are stopped from
   * reaching this handler — see the box's own onClick below.
   */
  function handlePdfClick(event) {
    if (!pageSize || !pixelsPerPoint) return;

    const container = pdfContainerRef.current;

    if (!container) return;

    const pageElement = container.querySelector(".react-pdf__Page");

    if (!pageElement) return;

    const rect = pageElement.getBoundingClientRect();

    const pointsPerPixel = 1 / pixelsPerPoint;

    const xPoints = (event.clientX - rect.left) * pointsPerPixel;

    const yPoints = (event.clientY - rect.top) * pointsPerPixel;

    setPlacement((current) => ({
      xPoints,
      yPoints,
      widthPoints: current?.widthPoints ?? DEFAULT_SIGNATURE_WIDTH_POINTS,
      heightPoints: current?.heightPoints ?? DEFAULT_SIGNATURE_HEIGHT_POINTS,
      rotationDeg: current?.rotationDeg ?? 0,
    }));
  }

  /*
   * Save the current signature + placement into the list, so more than
   * one signature can be added across the document before downloading.
   */
  function saveCurrentPlacement() {
    if (!hasSignature || !placement || !signaturePreview) return;

    const id =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : String(Date.now()) + Math.random();

    setSavedPlacements((current) => [
      ...current,
      {
        id,
        pageNumber,
        ...placement,
        signatureDataUrl: signaturePreview,
      },
    ]);

    // Clear the active box so the next tap starts a fresh placement,
    // rather than accidentally moving/resubmitting this saved one.
    setPlacement(null);
  }

  function removeSavedPlacement(id) {
    setSavedPlacements((current) => current.filter((item) => item.id !== id));
  }

  /*
   * Dragging the placement box: move, resize (bottom-right handle),
   * or rotate (handle above the box). Pointer capture keeps the drag
   * going even if the pointer leaves the small handle element.
   */
  function beginDrag(mode) {
    return function handlePointerDown(event) {
      event.preventDefault();
      event.stopPropagation();

      if (!placement || !pixelsPerPoint) return;

      const container = pdfContainerRef.current;
      const pageElement = container?.querySelector(".react-pdf__Page");

      if (!pageElement) return;

      const rect = pageElement.getBoundingClientRect();

      const centerClientX =
        rect.left + (placement.xPoints + placement.widthPoints / 2) * pixelsPerPoint;

      const centerClientY =
        rect.top + (placement.yPoints + placement.heightPoints / 2) * pixelsPerPoint;

      dragRef.current = {
        mode,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPlacement: placement,
        centerClientX,
        centerClientY,
        startAngleRad: Math.atan2(event.clientY - centerClientY, event.clientX - centerClientX),
      };

      event.currentTarget.setPointerCapture?.(event.pointerId);
    };
  }

  function handleDragMove(event) {
    const drag = dragRef.current;

    if (!drag || !pixelsPerPoint) return;

    event.preventDefault();

    const pointsPerPixel = 1 / pixelsPerPoint;

    if (drag.mode === "move") {
      const dxPoints = (event.clientX - drag.startClientX) * pointsPerPixel;
      const dyPoints = (event.clientY - drag.startClientY) * pointsPerPixel;

      setPlacement({
        ...drag.startPlacement,
        xPoints: drag.startPlacement.xPoints + dxPoints,
        yPoints: drag.startPlacement.yPoints + dyPoints,
      });
    } else if (drag.mode === "resize") {
      const dxPoints = (event.clientX - drag.startClientX) * pointsPerPixel;
      const dyPoints = (event.clientY - drag.startClientY) * pointsPerPixel;

      setPlacement({
        ...drag.startPlacement,
        widthPoints: Math.max(
          MIN_SIGNATURE_WIDTH_POINTS,
          drag.startPlacement.widthPoints + dxPoints,
        ),
        heightPoints: Math.max(
          MIN_SIGNATURE_HEIGHT_POINTS,
          drag.startPlacement.heightPoints + dyPoints,
        ),
      });
    } else if (drag.mode === "rotate") {
      const currentAngleRad = Math.atan2(
        event.clientY - drag.centerClientY,
        event.clientX - drag.centerClientX,
      );

      const deltaDeg = (currentAngleRad - drag.startAngleRad) * (180 / Math.PI);

      setPlacement({
        ...drag.startPlacement,
        rotationDeg: drag.startPlacement.rotationDeg + deltaDeg,
      });
    }
  }

  function endDrag() {
    dragRef.current = null;
  }

  /*
   * Load a data URL into an Image element we can draw onto a canvas.
   */
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = src;
    });
  }

  /*
   * Render a saved signature onto an offscreen canvas at its final
   * placement size and rotation, so the uploaded image already matches
   * what the on-screen preview showed. This means the backend never
   * needs to know about rotation — it just places a plain rectangle,
   * exactly like before.
   */
  async function buildSignatureBlobFor(item) {
    const sourceImage = await loadImage(item.signatureDataUrl);

    const widthPx = Math.max(1, Math.round(item.widthPoints * RENDER_SCALE));
    const heightPx = Math.max(1, Math.round(item.heightPoints * RENDER_SCALE));

    const offscreen = document.createElement("canvas");
    offscreen.width = widthPx;
    offscreen.height = heightPx;

    const context = offscreen.getContext("2d");

    context.save();
    context.translate(widthPx / 2, heightPx / 2);
    context.rotate((item.rotationDeg * Math.PI) / 180);

    const sourceAspect = sourceImage.width / sourceImage.height;
    const boxAspect = widthPx / heightPx;

    let drawWidth;
    let drawHeight;

    if (sourceAspect > boxAspect) {
      drawWidth = widthPx;
      drawHeight = widthPx / sourceAspect;
    } else {
      drawHeight = heightPx;
      drawWidth = heightPx * sourceAspect;
    }

    context.drawImage(sourceImage, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);

    context.restore();

    return new Promise((resolve) => {
      offscreen.toBlob(resolve, "image/png");
    });
  }

  /*
   * Submit signed PDF — applies every saved placement, plus the
   * currently active (not-yet-saved) one if there is one, one at a
   * time. Each call's output PDF becomes the input to the next, so the
   * final download has every signature on it.
   */
  async function handleSubmit(event) {
    event?.preventDefault?.();

    setStatus(null);

    if (!file) {
      setStatus({
        type: "error",
        message: "Please choose a PDF first.",
      });

      return;
    }

    const hasActiveDraft = hasSignature && placement && signaturePreview;

    const placementsToApply = [
      ...savedPlacements,
      ...(hasActiveDraft
        ? [
            {
              id: "current",
              pageNumber,
              ...placement,
              signatureDataUrl: signaturePreview,
            },
          ]
        : []),
    ];

    if (placementsToApply.length === 0) {
      setStatus({
        type: "error",
        message: "Please draw a signature and tap the PDF to place it.",
      });

      return;
    }

    setLoading(true);

    try {
      let currentFile = file;

      for (const item of placementsToApply) {
        const signatureBlob = await buildSignatureBlobFor(item);

        if (!signatureBlob) {
          throw new Error("Could not create your signature.");
        }

        const formData = new FormData();

        formData.append("file", currentFile, "document.pdf");

        formData.append("signature", signatureBlob, "signature.png");

        formData.append("page", String(item.pageNumber - 1));

        formData.append("x", String(item.xPoints));

        formData.append("y", String(item.yPoints));

        formData.append("width", String(item.widthPoints));

        formData.append("height", String(item.heightPoints));

        const response = await fetch(apiUrl("/edit/add-signature"), {
          method: "POST",
          body: formData,
        });

        if (!response.ok) {
          let message = "Could not sign the PDF.";

          try {
            const data = await response.json();

            if (data.detail) {
              message = data.detail;
            }
          } catch {
            // Keep default message
          }

          throw new Error(message);
        }

        // This signed result becomes the input for the next signature.
        currentFile = await response.blob();
      }

      setResult({
        blob: currentFile,
        url: window.URL.createObjectURL(currentFile),
        filename: (pendingFiles?.[0]?.name || "signed.pdf").replace(/\.[^.]+$/, "") + "-signed.pdf",
        contentType: "application/pdf",
        toolLabel: "Sign PDF",
      });

      setStatus({
        type: "success",
        message: "Signed. Opening the preview so you can name and download it.",
      });

      router.push("/preview");

      setSavedPlacements([]);
      setPlacement(null);
    } catch (error) {
      console.error("Sign PDF error:", error);

      setStatus({
        type: "error",
        message: error?.message || "Something went wrong.",
      });
    } finally {
      setLoading(false);
    }
  }

  const pageWidth = Math.round(BASE_PAGE_WIDTH * zoom);

  const totalSignatures = savedPlacements.length + (placement && hasSignature ? 1 : 0);

  /* ---------------- step 2: full-screen placement editor ---------------- */

  if (file && step === "place") {
    return (
      <div className="fixed inset-0 z-[1000] flex flex-col bg-canvas text-foreground">
        {/* Top bar */}
        <header className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-border bg-card/95 px-3 py-2.5 shadow-soft backdrop-blur sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setStep("sign")}
              className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-full border border-border bg-background px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              ← Change signature
            </button>
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-bold sm:max-w-xs">{file.name}</p>
              <p className="text-[11px] text-muted-foreground">
                {totalSignatures === 0
                  ? "Tap the page to place your signature"
                  : `${totalSignatures} signature${totalSignatures > 1 ? "s" : ""} placed`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={loading}
            className="inline-flex flex-shrink-0 items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-bold text-primary-foreground shadow-soft transition-opacity hover:opacity-90 disabled:opacity-60 sm:px-6"
          >
            {loading ? "Signing…" : "Sign PDF"}
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col">
          {/* Stage: same padded, freely scrollable viewport as the other editors */}
          <ZoomStage
            stageRef={pdfContainerRef}
            setScale={setZoom}
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            onClick={handlePdfClick}
            className="cursor-crosshair"
          >
            <Document
              file={file}
              onLoadSuccess={handlePdfLoadSuccess}
              onLoadError={handlePdfLoadError}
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
                  onLoadSuccess={handlePageLoadSuccess}
                  renderTextLayer={true}
                  renderAnnotationLayer={true}
                />

                {/* SAVED SIGNATURES — visible but locked in place */}
                {pixelsPerPoint &&
                  savedPlacements
                    .filter((item) => item.pageNumber === pageNumber)
                    .map((item) => (
                      <div
                        key={item.id}
                        style={{
                          position: "absolute",
                          left: item.xPoints * pixelsPerPoint,
                          top: item.yPoints * pixelsPerPoint,
                          width: item.widthPoints * pixelsPerPoint,
                          height: item.heightPoints * pixelsPerPoint,
                          transform: `rotate(${item.rotationDeg}deg)`,
                          transformOrigin: "center center",
                          pointerEvents: "none",
                          overflow: "hidden",
                        }}
                      >
                        <img
                          src={item.signatureDataUrl}
                          alt="Saved signature"
                          style={{ width: "100%", height: "100%", objectFit: "contain" }}
                        />
                      </div>
                    ))}

                {placement && pixelsPerPoint && (
                  <div
                    onClick={(event) => event.stopPropagation()}
                    onPointerDown={beginDrag("move")}
                    onPointerMove={handleDragMove}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    style={{
                      position: "absolute",
                      left: placement.xPoints * pixelsPerPoint,
                      top: placement.yPoints * pixelsPerPoint,
                      width: placement.widthPoints * pixelsPerPoint,
                      height: placement.heightPoints * pixelsPerPoint,
                      transform: `rotate(${placement.rotationDeg}deg)`,
                      transformOrigin: "center center",
                      background: signaturePreview
                        ? "rgba(255,255,255,0.85)"
                        : "rgba(28,110,92,0.08)",
                      touchAction: "none",
                    }}
                    className="flex cursor-move items-center justify-center overflow-hidden rounded-sm border-2 border-dashed border-primary text-xs text-primary"
                  >
                    {signaturePreview ? (
                      <img
                        src={signaturePreview}
                        alt="Signature preview"
                        style={{
                          width: "100%",
                          height: "100%",
                          objectFit: "contain",
                          pointerEvents: "none",
                        }}
                      />
                    ) : (
                      "Signature here"
                    )}

                    {/* RESIZE HANDLE */}
                    <SignHandle
                      position="bottom"
                      title="Drag to resize"
                      onPointerDown={beginDrag("resize")}
                      onPointerMove={handleDragMove}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                    />

                    {/* ROTATE HANDLE */}
                    <SignHandle
                      position="top"
                      rotate
                      title="Drag to rotate"
                      onPointerDown={beginDrag("rotate")}
                      onPointerMove={handleDragMove}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                    />
                  </div>
                )}
              </div>
            </Document>
          </ZoomStage>

          {/* Page + zoom pill */}
          <div className="pointer-events-none fixed inset-x-0 bottom-20 z-30 flex justify-center">
            <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-card/95 px-2 py-1.5 shadow-lift backdrop-blur">
              {numPages > 1 && (
                <>
                  <SignPillButton
                    label="Previous page"
                    disabled={pageNumber <= 1}
                    onClick={() => goToPage(pageNumber - 1)}
                  >
                    ‹
                  </SignPillButton>
                  <span className="min-w-[58px] text-center text-xs font-semibold">
                    {pageNumber} / {numPages}
                  </span>
                  <SignPillButton
                    label="Next page"
                    disabled={pageNumber >= numPages}
                    onClick={() => goToPage(pageNumber + 1)}
                  >
                    ›
                  </SignPillButton>
                  <span className="mx-1 h-5 w-px bg-border" />
                </>
              )}
              <SignPillButton
                label="Zoom out"
                disabled={zoom <= MIN_ZOOM}
                onClick={() => adjustZoom(-ZOOM_STEP)}
              >
                −
              </SignPillButton>
              <button
                type="button"
                onClick={resetZoom}
                className="min-w-[46px] text-center text-xs font-semibold text-foreground"
              >
                {Math.round(zoom * 100)}%
              </button>
              <SignPillButton
                label="Zoom in"
                disabled={zoom >= MAX_ZOOM}
                onClick={() => adjustZoom(ZOOM_STEP)}
              >
                +
              </SignPillButton>
            </div>
          </div>

          {/* Bottom action bar: save placement + saved list */}
          <div className="flex-shrink-0 border-t border-border bg-card/90 px-3 py-2.5 backdrop-blur sm:px-5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={saveCurrentPlacement}
                disabled={!placement || !hasSignature}
                className="rounded-full border border-border bg-background px-3 py-1.5 text-xs font-bold text-foreground transition-colors hover:bg-secondary disabled:opacity-40"
              >
                + Save this signature here
              </button>

              {savedPlacements.map((item, index) => (
                <span
                  key={item.id}
                  className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-xs"
                >
                  Signature {index + 1} — Page {item.pageNumber}
                  <button
                    type="button"
                    aria-label={`Remove signature ${index + 1}`}
                    onClick={() => removeSavedPlacement(item.id)}
                    className="font-bold text-destructive"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>

            {status && <p className={`status-message ${status.type}`}>{status.message}</p>}
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- step 1: create the signature ---------------- */

  return (
    <div>
      <Navbar />

      <div className="container tool-page">
        <h1>Sign PDF</h1>

        <p
          style={{
            color: "#6b7280",
            fontSize: 14,
            marginTop: -4,
          }}
        >
          Upload a PDF, draw your signature, then place it where you want on the page.
        </p>

        <form onSubmit={handleSubmit}>
          {/* FILE UPLOAD */}

          <UploadBox
            files={pendingFiles}
            onFilesSelected={handleFilesSelected}
            multiple={false}
            accept="application/pdf"
          />

          {/* SIGNATURE PAD */}

          {file && (
            <>
              <div className="field">
                <label>Draw your signature</label>

                {/* PEN COLOR PICKER */}

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    marginBottom: 8,
                  }}
                >
                  {PEN_COLORS.map((color) => (
                    <button
                      key={color.value}
                      type="button"
                      title={color.label}
                      onClick={() => setPenColor(color.value)}
                      style={{
                        width: 26,
                        height: 26,
                        borderRadius: "50%",
                        background: color.value,
                        border:
                          penColor === color.value ? "3px solid #1c6e5c" : "1px solid #d1d5db",
                        cursor: "pointer",
                        padding: 0,
                      }}
                    />
                  ))}

                  <input
                    type="color"
                    title="Custom color"
                    value={penColor}
                    onChange={(event) => setPenColor(event.target.value)}
                    style={{
                      width: 30,
                      height: 26,
                      border: "1px solid #d1d5db",
                      borderRadius: 6,
                      padding: 0,
                      cursor: "pointer",
                      background: "none",
                    }}
                  />
                </div>

                <canvas
                  ref={signatureCanvasRef}
                  width={500}
                  height={180}
                  style={{
                    width: "100%",
                    maxWidth: 500,
                    height: 180,
                    border: "1px solid #e2e5e3",
                    borderRadius: 10,
                    background: "#fafafa",
                    display: "block",
                    touchAction: "none",
                  }}
                  onMouseDown={startDrawing}
                  onMouseMove={draw}
                  onMouseUp={stopDrawing}
                  onMouseLeave={stopDrawing}
                  onTouchStart={startDrawing}
                  onTouchMove={draw}
                  onTouchEnd={stopDrawing}
                />

                <button
                  type="button"
                  className="tool-card"
                  style={{
                    marginTop: 8,
                  }}
                  onClick={clearSignatureCanvas}
                >
                  Clear Signature
                </button>

                {/* TYPED SIGNATURE */}
                <div
                  style={{
                    marginTop: 12,
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 8,
                    alignItems: "center",
                  }}
                >
                  <input
                    type="text"
                    value={typedName}
                    placeholder="Or type your name"
                    onChange={(event) => setTypedName(event.target.value)}
                    style={{
                      flex: "1 1 160px",
                      minWidth: 140,
                      padding: "8px 10px",
                      border: "1px solid #d1d5db",
                      borderRadius: 8,
                      fontFamily: typedFont,
                      fontSize: 18,
                    }}
                  />
                  <select
                    value={typedFont}
                    onChange={(event) => setTypedFont(event.target.value)}
                    style={{
                      padding: "8px 10px",
                      border: "1px solid #d1d5db",
                      borderRadius: 8,
                    }}
                  >
                    <option value="'Brush Script MT', 'Segoe Script', cursive">Handwritten</option>
                    <option value="Georgia, 'Times New Roman', serif">Classic</option>
                    <option value="'Trebuchet MS', Arial, sans-serif">Simple</option>
                  </select>
                  <button
                    type="button"
                    className="tool-card"
                    onClick={applyTypedSignature}
                    disabled={!typedName.trim()}
                  >
                    Use typed signature
                  </button>
                </div>
              </div>

              <button
                type="button"
                className="upload-button"
                style={{ width: "100%" }}
                disabled={!hasSignature}
                onClick={() => setStep("place")}
              >
                {hasSignature ? "Continue to place signature" : "Draw or type your signature first"}
              </button>
            </>
          )}
        </form>

        {status && <p className={`status-message ${status.type}`}>{status.message}</p>}
      </div>
    </div>
  );
}

function SignHandle({ position, rotate, title, ...handlers }) {
  return (
    <div
      title={title}
      {...handlers}
      style={{ touchAction: "none" }}
      className={`absolute -right-3 ${
        position === "top" ? "-top-3" : "-bottom-3"
      } flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border-2 border-card bg-primary text-[11px] font-bold text-primary-foreground shadow-soft`}
    >
      {rotate ? "↻" : "↘"}
    </div>
  );
}

function SignPillButton({ label, disabled, onClick, children }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-base text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
    >
      {children}
    </button>
  );
}
