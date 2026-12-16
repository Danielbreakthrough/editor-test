"use client";

import { useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { usePinchZoom } from "@/hooks/usePinchZoom";
import { ChevronLeft, ChevronRight, Loader2, ZoomIn, ZoomOut } from "lucide-react";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

/** Paged PDF viewer with zoom + page navigation. `file` is a Blob or URL. */
export default function PdfViewer({ file, initialWidth = 720 }) {
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [zoom, setZoom] = useState(1);
  const stageRef = useRef(null);

  usePinchZoom(stageRef, setZoom, { min: 0.5, max: 2.5 });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-3 py-2 shadow-soft">
        <div className="flex items-center gap-1">
          <button
            className="flex size-9 items-center justify-center rounded-xl border border-border disabled:opacity-40"
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            disabled={pageNumber <= 1}
            aria-label="Previous page"
          >
            <ChevronLeft className="size-4" />
          </button>
          <span className="px-2 text-sm font-semibold tabular-nums">
            Page {pageNumber} {numPages ? `of ${numPages}` : ""}
          </span>
          <button
            className="flex size-9 items-center justify-center rounded-xl border border-border disabled:opacity-40"
            onClick={() => setPageNumber((p) => Math.min(numPages || 1, p + 1))}
            disabled={!numPages || pageNumber >= numPages}
            aria-label="Next page"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            className="flex size-9 items-center justify-center rounded-xl border border-border"
            onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
            aria-label="Zoom out"
          >
            <ZoomOut className="size-4" />
          </button>
          <span className="w-14 text-center text-sm font-semibold tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            className="flex size-9 items-center justify-center rounded-xl border border-border"
            onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))}
            aria-label="Zoom in"
          >
            <ZoomIn className="size-4" />
          </button>
        </div>
      </div>

      <div
        ref={stageRef}
        className="flex justify-center overflow-auto rounded-3xl bg-canvas p-4 sm:p-8"
      >
        <Document
          file={file}
          onLoadSuccess={({ numPages: total }) => {
            setNumPages(total);
            setPageNumber(1);
          }}
          loading={
            <div className="flex h-64 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading preview…
            </div>
          }
          error={
            <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
              This file can't be previewed here — you can still download it.
            </div>
          }
        >
          <div className="overflow-hidden rounded-xl shadow-lift">
            <Page
              pageNumber={pageNumber}
              width={Math.round(initialWidth * zoom)}
              renderAnnotationLayer={false}
            />
          </div>
        </Document>
      </div>
    </div>
  );
}
