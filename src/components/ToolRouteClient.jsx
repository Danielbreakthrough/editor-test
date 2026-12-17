"use client";

import dynamic from "next/dynamic";
import ToolRunner from "@/components/ToolRunner";

const loadingEditor = () => (
  <main className="flex min-h-[60vh] items-center justify-center text-sm text-muted-foreground" aria-live="polite">
    Opening your workspace…
  </main>
);

const EditPdfTool = dynamic(() => import("@/components/EditPdfTool"), { ssr: false, loading: loadingEditor });
const SignPdfTool = dynamic(() => import("@/components/SignPdfTool"), { ssr: false, loading: loadingEditor });
const WatermarkPdfTool = dynamic(() => import("@/components/WatermarkPdfTool"), { ssr: false, loading: loadingEditor });
const CvBuilder = dynamic(() => import("@/components/CvBuilder"), { ssr: false, loading: loadingEditor });

export default function ToolRouteClient({ tool }) {
  if (tool.slug === "edit-pdf") return <EditPdfTool />;
  if (tool.slug === "sign-pdf") return <SignPdfTool />;
  if (tool.slug === "watermark") return <WatermarkPdfTool />;
  if (tool.slug === "cv-builder") return <CvBuilder />;
  return <ToolRunner tool={tool} />;
}
