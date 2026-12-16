"use client";

import dynamic from "next/dynamic";

const EditPdf = dynamic(() => import("@/components/EditPdfTool"), {
  ssr: false,
  loading: () => (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 text-center text-sm text-muted-foreground">
      Preparing the PDF editor…
    </main>
  ),
});

export default function ClientEditPdf() {
  return <EditPdf />;
}
