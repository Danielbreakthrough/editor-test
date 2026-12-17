"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, FileText } from "lucide-react";
import AuthModal from "./AuthModal";
import { useAuth } from "@/context/AuthContext";
import { TOOL_CATEGORIES } from "@/lib/tools";

export default function Navbar() {
  const { user, ready, logout } = useAuth();
  const [authMode, setAuthMode] = useState(null);

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="inline-flex items-center gap-2.5 rounded-lg text-foreground" aria-label="DocNaija PDF editor home">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <FileText className="size-5" aria-hidden="true" />
            </span>
            <span className="font-display text-lg font-extrabold tracking-tight">Doc<span className="text-primary">Naija</span></span>
          </Link>
          <div className="flex items-center gap-2">
            <details className="group relative">
              <summary
                aria-label="Browse tools by category"
                className="flex cursor-pointer list-none items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted [&::-webkit-details-marker]:hidden"
              >
                <span className="hidden sm:inline">Tools</span>
                <span className="sm:hidden">Browse</span>
                <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <nav
                aria-label="Tools by category"
                className="fixed left-4 right-4 top-[4.5rem] z-50 grid max-h-[min(75vh,38rem)] grid-cols-1 gap-4 overflow-y-auto rounded-2xl border border-border bg-card p-4 shadow-lift sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-3 sm:w-[min(92vw,50rem)] sm:grid-cols-2 lg:grid-cols-4"
              >
                {TOOL_CATEGORIES.map((category) => (
                  <section key={category.name} aria-labelledby={`tools-${category.name.toLowerCase()}`}>
                    <h2 id={`tools-${category.name.toLowerCase()}`} className="text-sm font-bold text-foreground">
                      {category.name}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{category.blurb}</p>
                    <ul className="mt-2 space-y-1">
                      {category.tools.map((tool) => (
                        <li key={tool.slug}>
                          <Link
                            href={`/tool/${tool.slug}`}
                            onClick={(event) => {
                              const menu = event.currentTarget.closest("details");
                              if (menu) menu.open = false;
                            }}
                            className="block rounded-lg px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            {tool.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </nav>
            </details>
            <span className="hidden rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-muted-foreground sm:inline-flex sm:text-sm">
              Free editing · sign in to download
            </span>
            {!ready ? null : user ? (
              <>
                <Link href="/admin" className="tool-card px-3 py-2 text-sm">{user.role === "admin" ? "Admin" : "Admin setup"}</Link>
                <span className="hidden max-w-40 truncate text-sm text-muted-foreground md:inline">{user.email}</span>
                <button className="tool-card px-3 py-2 text-sm" onClick={() => void logout()}>Log out</button>
              </>
            ) : (
              <>
                <button className="tool-card px-3 py-2 text-sm" onClick={() => setAuthMode("login")}>Log in</button>
                <button className="primary-button px-3 py-2 text-sm" onClick={() => setAuthMode("signup")}>Sign up</button>
              </>
            )}
          </div>
        </div>
      </header>
      {authMode && <AuthModal mode={authMode} onClose={() => setAuthMode(null)} onSwitchMode={setAuthMode} />}
    </>
  );
}
