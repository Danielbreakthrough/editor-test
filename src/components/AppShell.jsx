"use client";

import Navbar from "./Navbar";

export function AppShell({ children, wide = false }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex-1">{children}</main>
      <footer className="border-t border-border/70 py-8">
        <div
          className={`mx-auto flex w-full ${wide ? "max-w-7xl" : "max-w-6xl"} flex-col items-center justify-between gap-2 px-4 text-sm text-muted-foreground sm:flex-row sm:px-6`}
        >
          <span className="font-display font-bold text-foreground">
            Doc<span className="text-primary">Naija</span>
          </span>
          <span>Document tools that work on any device. Preview everything before you download.</span>
        </div>
      </footer>
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
      <div>
        {eyebrow && (
          <span className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
            {eyebrow}
          </span>
        )}
        <h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">{title}</h1>
        {description && (
          <p className="mt-2 max-w-2xl text-muted-foreground">{description}</p>
        )}
      </div>
      {actions}
    </div>
  );
}
