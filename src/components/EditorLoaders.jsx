"use client";

// The three canvas editors touch browser-only APIs (pdf.js, DOMMatrix, canvas),
// so they are loaded on the client only, with a friendly placeholder meanwhile.
import dynamic from "next/dynamic";
import { EditorFallback } from "./EditorFallback";

export const EditPdfEditor = dynamic(() => import("./EditPdfTool"), {
  ssr: false,
  loading: () => <EditorFallback title="Opening the PDF editor…" />,
});

export const WatermarkEditor = dynamic(() => import("./WatermarkPdfTool"), {
  ssr: false,
  loading: () => <EditorFallback title="Opening the watermark workspace…" />,
});

export const SignEditor = dynamic(() => import("./SignPdfTool"), {
  ssr: false,
  loading: () => <EditorFallback title="Opening the signing workspace…" />,
});
