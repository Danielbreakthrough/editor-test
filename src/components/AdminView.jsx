"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import { AppShell, PageHeader } from "@/components/AppShell";
import { useAuth } from "@/context/AuthContext";
import { apiFetch, parseJson } from "@/lib/api";

export default function AdminView() {
  const { user, ready, refresh } = useAuth();
  const [setupKey, setSetupKey] = useState("");
  const [amount, setAmount] = useState(500);
  const [paymentsOn, setPaymentsOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const { data: setupStatus, mutate: refreshSetup } = useSWR(
    ready ? "admin-setup-status" : null,
    () => apiFetch("/admin/setup-status").then(parseJson),
    { shouldRetryOnError: false },
  );
  const { data: overviewData, mutate: refreshOverview } = useSWR(
    ready && user?.role === "admin" ? "admin-overview" : null,
    () => apiFetch("/admin/overview").then(parseJson),
    { shouldRetryOnError: false },
  );
  const setupNeeded = setupStatus?.needs_setup ?? false;
  const overview = overviewData ?? null;
  const load = () => Promise.all([refreshSetup(), refreshOverview()]);

  useEffect(() => {
    if (!overview) return;
    setAmount(overview.plan.amount_naira);
    setPaymentsOn(overview.payment_enabled);
  }, [overview]);

  async function runAction(action, successMessage) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(successMessage);
      await load();
      await refresh();
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      setBusy(false);
    }
  }

  async function bootstrap(event) {
    event.preventDefault();
    await runAction(() => apiFetch("/admin/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setup_key: setupKey }),
    }).then(parseJson), "Administrator access enabled.");
  }

  async function saveSettings(event) {
    event.preventDefault();
    await runAction(() => apiFetch("/admin/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount_naira: Number(amount), payment_enabled: paymentsOn }),
    }).then(parseJson), "Subscription settings saved.");
  }

  async function updateUser(target, changes) {
    await runAction(() => apiFetch(`/admin/users/${encodeURIComponent(target.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes),
    }).then(parseJson), "Account updated.");
  }

  async function cancelSubscription(target) {
    if (!window.confirm(`Cancel the subscription for ${target.email}?`)) return;
    await runAction(() => apiFetch(`/admin/users/${encodeURIComponent(target.id)}/cancel-subscription`, { method: "POST" }).then(parseJson), "Subscription cancelled.");
  }

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
        <PageHeader eyebrow="Administration" title="Business controls" description="Manage access, subscriptions, and Paystack availability." />
        {!ready ? <p className="mt-8 text-muted-foreground">Checking administrator access…</p> : !user ? (
          <p className="mt-8 rounded-2xl border border-border bg-card p-5 text-sm">Log in with your account first. The sign-in controls are in the top navigation.</p>
        ) : user.role !== "admin" && setupNeeded ? (
          <form onSubmit={bootstrap} className="mt-8 max-w-xl rounded-3xl border border-border bg-card p-6 shadow-soft">
            <h2 className="font-display text-xl font-bold">Set up the first administrator</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">This can only be claimed once. Enter the ADMIN_SETUP_KEY configured on the server.</p>
            <div className="field mt-5 mb-0"><label htmlFor="admin-setup-key">Administrator setup key</label><input id="admin-setup-key" type="password" autoComplete="off" value={setupKey} onChange={(event) => setSetupKey(event.target.value)} required /></div>
            <button className="primary-button mt-4" disabled={busy}>{busy ? "Setting up…" : "Claim administrator access"}</button>
          </form>
        ) : user.role !== "admin" ? (
          <p className="mt-8 rounded-2xl border border-border bg-card p-5 text-sm">Administrator access is required to view this page.</p>
        ) : (
          <div className="mt-8 flex flex-col gap-8">
            {overview && <>
              <section className="rounded-3xl border border-border bg-card p-6 shadow-soft">
                <h2 className="font-display text-xl font-bold">Subscription settings</h2>
                <p className="mt-1 text-sm text-muted-foreground">Payments are switched off by default. With payments off, signed-in users can download for free.</p>
                <form onSubmit={saveSettings} className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-end">
                  <div className="field mb-0 flex-1"><label htmlFor="subscription-amount">Monthly amount (NGN)</label><input id="subscription-amount" type="number" min="50" max="10000000" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} required /></div>
                  <label className="flex min-h-11 items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={paymentsOn} onChange={(event) => setPaymentsOn(event.target.checked)} /> Enable payments</label>
                  <button className="primary-button" disabled={busy}>{busy ? "Saving…" : "Save settings"}</button>
                </form>
                <p className="mt-3 text-xs text-muted-foreground">Paystack {overview.paystack_configured ? "is configured" : "needs server-side test/live secret and callback URL before payments can be enabled"}. Never enter provider secrets here.</p>
              </section>
              <section className="rounded-3xl border border-border bg-card p-6 shadow-soft">
                <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-display text-xl font-bold">Accounts</h2><p className="mt-1 text-sm text-muted-foreground">{overview.users.length} registered accounts</p></div></div>
                <div className="mt-5 flex flex-col divide-y divide-border">
                  {overview.users.map((account) => (
                    <article key={account.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0"><p className="truncate font-semibold">{account.email}</p><p className="mt-1 text-xs text-muted-foreground">{account.role} · {account.status} · subscription {account.subscription_status || "none"}</p></div>
                      <div className="flex flex-wrap gap-2">
                        <button className="tool-card px-3 py-2 text-sm" disabled={busy || account.id === user.id && account.status === "active"} onClick={() => updateUser(account, { status: account.status === "active" ? "suspended" : "active" })}>{account.status === "active" ? "Suspend" : "Reactivate"}</button>
                        <button className="tool-card px-3 py-2 text-sm" disabled={busy} onClick={() => updateUser(account, { role: account.role === "admin" ? "user" : "admin" })}>{account.role === "admin" ? "Remove admin" : "Make admin"}</button>
                        {account.subscription_status === "active" && <button className="tool-card px-3 py-2 text-sm" disabled={busy} onClick={() => cancelSubscription(account)}>Cancel subscription</button>}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            </>}
          </div>
        )}
        {error && <p role="alert" className="status-message error mt-5">{error}</p>}
        {notice && <p role="status" className="status-message success mt-5">{notice}</p>}
      </div>
    </AppShell>
  );
}
