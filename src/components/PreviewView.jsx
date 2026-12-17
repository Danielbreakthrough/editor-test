"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import useSWR from "swr";
import useSWRMutation from "swr/mutation";
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Printer,
  RefreshCw,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, parseJson, saveBlob } from "@/lib/api";
import { usePendingFiles } from "@/context/FileContext";
import { useAuth } from "@/context/AuthContext";
import AuthModal from "@/components/AuthModal";

// pdf.js needs the browser, so the viewer is loaded on the client only.
const PdfViewer = dynamic(() => import("@/components/PdfViewer"), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center rounded-3xl bg-canvas text-sm text-muted-foreground">
      Preparing preview…
    </div>
  ),
});

export default function PreviewView() {
  const { result, clearResult } = usePendingFiles();
  const router = useRouter();
  const [name, setName] = useState("");
  const [authMode, setAuthMode] = useState(null);
  const [accessError, setAccessError] = useState("");
  const [paymentReturn, setPaymentReturn] = useState(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const { isLoggedIn } = useAuth();
  const { data: access, error: accessFetchError, mutate: refreshAccess } = useSWR(
    `billing-access:${isLoggedIn}`,
    () => apiFetch("/billing/access").then(parseJson),
    { shouldRetryOnError: false },
  );
  const { trigger: verifyPayment } = useSWRMutation("/billing/verify", (url, { arg }) =>
    apiFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference: arg }),
    }).then(parseJson),
  );

  // Default the download name to the file the user gave us.
  useEffect(() => {
    if (result?.filename) setName(result.filename.replace(/\.[^.]+$/, ""));
  }, [result?.filename]);

  useEffect(() => {
    const reference = new URLSearchParams(window.location.search).get("reference");
    if (!reference || !isLoggedIn) return;
    setPaymentReturn("verifying");
    verifyPayment(reference)
      .then(() => refreshAccess())
      .then(() => setPaymentReturn("success"))
      .catch((error) => {
        setPaymentReturn("error");
        setAccessError(error.message);
      });
  }, [isLoggedIn, verifyPayment, refreshAccess]);

  async function handleDownload() {
    setAccessError("");
    try {
      const latest = (await refreshAccess()) ?? access;
      if (!latest.authenticated) {
        setAuthMode("login");
        return;
      }
      if (!latest.can_download) {
        setAccessError("An active subscription is required before downloading.");
        return;
      }
      saveBlob(result.blob, `${(name || "document").trim()}${extensionOf(result.filename)}`);
    } catch (error) {
      setAccessError(error.message);
    }
  }

  async function handleCheckout() {
    setCheckoutBusy(true);
    setAccessError("");
    const paymentTab = window.open("about:blank", "_blank");
    if (!paymentTab) {
      setAccessError("Allow pop-ups for this site to open secure Paystack checkout while keeping your document here.");
      setCheckoutBusy(false);
      return;
    }
    try {
      const checkout = await apiFetch("/billing/checkout", { method: "POST" }).then(parseJson);
      paymentTab.opener = null;
      paymentTab.location.href = checkout.authorization_url;
    } catch (error) {
      paymentTab.close();
      setAccessError(error.message);
    } finally {
      setCheckoutBusy(false);
    }
  }

  function extensionOf(filename) {
    const match = filename?.match(/\.[^.]+$/);
    return match ? match[0] : "";
  }

  function printResult(url) {
    if (!url) return;
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    frame.src = url;
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } catch {
        window.open(url, "_blank");
      }
    };
    document.body.appendChild(frame);
  }


  if (!result) {
    return (
      <AppShell>
        <div className="mx-auto w-full max-w-2xl px-4 py-24 text-center sm:px-6">
          <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary-soft text-primary">
            <FileText className="size-6" />
          </span>
          <h1 className="mt-5 font-display text-2xl font-bold">{paymentReturn === "success" ? "Payment verified" : "Nothing to preview yet"}</h1>
          <p className="mt-2 text-muted-foreground">
            {paymentReturn === "verifying"
              ? "Checking your Paystack payment securely…"
              : paymentReturn === "success"
                ? "Your subscription is active. Return to the other tab to download your document."
                : "Run a tool first and the finished document will land here."}
          </p>
          {paymentReturn === "error" && accessError && <p role="alert" className="status-message error mt-4">{accessError}</p>}
          <Link href="/" className="primary-button mt-6">
            Pick a tool
          </Link>
        </div>
      </AppShell>
    );
  }

  const isPdf =
    result.contentType?.includes("pdf") || result.filename?.toLowerCase().endsWith(".pdf");
  const isImage = result.contentType?.startsWith("image/");

  return (
    <>
    <AppShell wide>
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        <button
          onClick={() =>
            router.push(result.toolSlug ? `/tool/${result.toolSlug}` : "/")
          }
          className="mb-6 inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" /> Back to {result.toolLabel || "tools"}
        </button>

        <div className="grid gap-8 lg:grid-cols-[1fr_20rem]">
          <div className="order-2 lg:order-1">
            {result.text != null ? (
              <div className="rounded-3xl border border-border bg-card p-6 shadow-soft">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold">Extracted text</h2>
                  <button
                    className="tool-card"
                    onClick={() => navigator.clipboard?.writeText(result.text || "")}
                  >
                    <Copy className="size-4" /> Copy
                  </button>
                </div>
                <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap rounded-2xl bg-muted p-4 text-sm">
                  {result.text}
                </pre>
              </div>
            ) : isPdf ? (
              <PdfViewer file={result.blob} />
            ) : isImage ? (
              <div className="flex justify-center rounded-3xl bg-canvas p-6">
                <img
                  src={result.url}
                  alt={result.filename || "Result preview"}
                  className="max-h-[36rem] rounded-xl shadow-lift"
                />
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 rounded-3xl bg-canvas px-6 py-24 text-center">
                <FileText className="size-10 text-muted-foreground" strokeWidth={1.4} />
                <p className="font-display text-lg font-bold">{result.filename}</p>
                <p className="max-w-sm text-sm text-muted-foreground">
                  This file type can't be shown on screen, but it's ready and waiting for you.
                </p>
              </div>
            )}
          </div>

          <aside className="order-1 space-y-4 lg:order-2">
            <div className="rounded-3xl border border-border bg-card p-6 shadow-soft">
              <span className="inline-flex items-center gap-2 rounded-full bg-primary-soft px-3 py-1 text-xs font-bold uppercase tracking-[0.14em] text-primary">
                <CheckCircle2 className="size-3.5" /> Ready
              </span>
              <h1 className="mt-4 font-display text-2xl font-extrabold">Your document is ready</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                Look it over below. Nothing is saved to your device until you download.
              </p>

              <dl className="mt-5 space-y-3 border-t border-border pt-5 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Tool</dt>
                  <dd className="text-right font-semibold">{result.toolLabel}</dd>
                </div>
                {result.filename && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">File</dt>
                    <dd className="max-w-[10rem] truncate text-right font-semibold">
                      {result.filename}
                    </dd>
                  </div>
                )}
                {result.blob && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Size</dt>
                    <dd className="text-right font-semibold">
                      {(result.blob.size / 1024).toFixed(0)} KB
                    </dd>
                  </div>
                )}
              </dl>

              {result.blob && (
                <>
                  <div className="field mt-6 mb-0">
                    <label htmlFor="download-name">Save it as</label>
                    <div className="flex items-center gap-2">
                      <input
                        id="download-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="File name"
                      />
                      <span className="text-sm font-semibold text-muted-foreground">
                        {extensionOf(result.filename)}
                      </span>
                    </div>
                  </div>

                  <button
                    className="primary-button mt-4 w-full"
                    onClick={handleDownload}
                  >
                    <Download className="size-4" /> {isLoggedIn ? "Download" : "Log in to download"}
                  </button>
                  {access?.payment_enabled && isLoggedIn && !access.subscription_active && (
                    <>
                      <button className="tool-card mt-3 w-full justify-center" onClick={handleCheckout} disabled={checkoutBusy}>
                        {checkoutBusy ? "Connecting to Paystack…" : `Subscribe · ₦${access.amount_naira?.toLocaleString("en-NG")}/month`}
                      </button>
                      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Secure checkout opens in a new tab so this document stays available here.</p>
                    </>
                  )}
                  {(accessError || accessFetchError?.message) && <p role="alert" className="status-message error mt-3">{accessError || accessFetchError.message}</p>}
                  {!access && !accessError && !accessFetchError && <p className="mt-3 text-center text-xs text-muted-foreground">Checking download access…</p>}

                  {(isPdf || isImage) && access?.can_download && (
                    <button
                      className="tool-card mt-3 w-full justify-center"
                      onClick={() => printResult(result.url)}
                    >
                      <Printer className="size-4" /> Print
                    </button>
                  )}
                </>
              )}


              <button
                className="tool-card mt-3 w-full justify-center"
                onClick={() => {
                  clearResult();
                  router.push(result.toolSlug ? `/tool/${result.toolSlug}` : "/");
                }}
              >
                <RefreshCw className="size-4" /> Run again
              </button>
            </div>

            <Link
              href="/"
              className="block rounded-3xl border border-dashed border-border p-5 text-center text-sm font-semibold text-muted-foreground hover:border-primary hover:text-primary"
            >
              Try another tool
            </Link>
          </aside>
        </div>
      </div>
    </AppShell>
    {authMode && <AuthModal mode={authMode} onClose={() => setAuthMode(null)} onSwitchMode={setAuthMode} />}
    </>
  );
}
