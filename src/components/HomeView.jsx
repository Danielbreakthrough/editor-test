"use client";

import Link from "next/link";
import { ArrowRight, FileCheck2, Lock, Sparkles, Zap } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import UploadBox from "@/components/UploadBox";
import { TOOL_CATEGORIES } from "@/lib/tools";
import { usePendingFiles } from "@/context/FileContext";

const HIGHLIGHTS = [
  { icon: Zap, title: "One upload, every tool", text: "Drop a file once and switch tools freely." },
  { icon: FileCheck2, title: "Preview before download", text: "See the finished document first." },
  { icon: Lock, title: "Files stay yours", text: "Processed on demand, never shown publicly." },
];

export default function HomeView() {
  const { pendingFiles, setPendingFiles } = usePendingFiles();
  const toolCount = TOOL_CATEGORIES.reduce((total, c) => total + c.tools.length, 0);

  return (
    <AppShell>
      <section className="bg-hero border-b border-border">
        <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:py-24">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-card/70 px-3 py-1 text-xs font-bold uppercase tracking-[0.16em] text-primary">
              <Sparkles className="size-3.5" /> Document tools, made simple
            </span>
            <h1 className="mt-6 font-display text-4xl font-extrabold leading-[1.05] sm:text-5xl lg:text-6xl">
              Handle any document,
              <br />
              right from your phone.
            </h1>
            <p className="mt-5 max-w-xl text-lg text-muted-foreground">
              Convert, edit, merge and compress in a workspace built for real work — and check the
              result on screen before anything downloads.
            </p>

            <dl className="mt-9 grid gap-5 sm:grid-cols-3">
              {HIGHLIGHTS.map(({ icon: Icon, title, text }) => (
                <div key={title} className="flex gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-card text-primary shadow-soft">
                    <Icon className="size-4.5" strokeWidth={1.8} />
                  </span>
                  <div>
                    <dt className="text-sm font-bold">{title}</dt>
                    <dd className="text-sm text-muted-foreground">{text}</dd>
                  </div>
                </div>
              ))}
            </dl>
          </div>

          <div className="rounded-[2rem] border border-border bg-card/80 p-5 shadow-lift backdrop-blur sm:p-6">
            <UploadBox files={pendingFiles} onFilesSelected={setPendingFiles} multiple={false} />

            {pendingFiles.length > 0 && (
              <div
                role="status"
                className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-primary-soft px-4 py-3 text-sm font-semibold text-primary"
              >
                <span>File ready — pick a tool to continue.</span>
                <a href="#tools" className="inline-flex items-center gap-1 underline underline-offset-4">
                  Choose tool <ArrowRight className="size-4" />
                </a>
              </div>
            )}
          </div>
        </div>
      </section>

      <section id="tools" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
              Everything in one place
            </span>
            <h2 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">Choose a tool</h2>
          </div>
          <span className="rounded-full border border-border bg-card px-3 py-1 text-sm font-semibold text-muted-foreground">
            {toolCount} tools
          </span>
        </div>

        <div className="mt-10 space-y-12">
          {TOOL_CATEGORIES.map((category) => (
            <div key={category.name}>
              <div className="mb-5">
                <h3 className="font-display text-xl font-bold">{category.name}</h3>
                <p className="text-sm text-muted-foreground">{category.blurb}</p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {category.tools.map((tool) => (
                  <Link
                    key={tool.slug}
                    href={`/tool/${tool.slug}`}
                    className="group flex h-full flex-col items-start gap-2 rounded-2xl border border-border bg-card p-5 text-left shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-lift"
                  >
                    <span className="flex w-full items-start justify-between gap-3">
                      <span className="font-display text-base font-bold">
                        {tool.short || tool.label}
                      </span>
                      <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                    </span>
                    <span className="text-sm text-muted-foreground">{tool.description}</span>
                  </Link>
                ))}
              </div>
            </div>
          ))}

          <div>
            <div className="mb-5">
              <h3 className="font-display text-xl font-bold">Career documents</h3>
              <p className="text-sm text-muted-foreground">
                Build a CV that reads well on paper and on screen.
              </p>
            </div>
            <Link
              href="/cv-builder"
              className="group flex items-center justify-between gap-4 rounded-2xl bg-ink p-6 text-ink-foreground shadow-lift"
            >
              <span>
                <span className="block font-display text-lg font-bold">Build my CV</span>
                <span className="block text-sm text-ink-foreground/70">
                  Fill in your details and get a polished PDF in one step.
                </span>
              </span>
              <ArrowRight className="size-5 transition-transform group-hover:translate-x-1" />
            </Link>
          </div>
        </div>
      </section>
    </AppShell>
  );
}
