"use client";

import Link from "next/link";
import { useState } from "react";
import { FileText } from "lucide-react";
import AuthModal from "./AuthModal";
import { useAuth } from "@/context/AuthContext";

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
