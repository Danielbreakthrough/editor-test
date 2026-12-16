"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { LogOut, Mail } from "lucide-react";
import { AppShell, PageHeader } from "@/components/AppShell";
import { useAuth } from "@/context/AuthContext";

export default function AccountView() {
  const { email, isLoggedIn, ready, logout } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (ready && !isLoggedIn) router.replace("/");
  }, [ready, isLoggedIn, router]);

  if (!ready || !isLoggedIn) return null;

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
        <PageHeader eyebrow="Account" title="Your account" description="Details tied to this session." />

        <div className="mt-8 rounded-3xl border border-border bg-card p-6 shadow-soft">
          <div className="flex items-center gap-4">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-primary-soft text-primary">
              <Mail className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
                Email address
              </p>
              <p className="truncate font-display text-lg font-bold">{email}</p>
            </div>
          </div>

          <button
            className="tool-card mt-6 w-full justify-center"
            onClick={() => {
              logout();
              router.push("/");
            }}
          >
            <LogOut className="size-4" /> Log out
          </button>
        </div>
      </div>
    </AppShell>
  );
}
