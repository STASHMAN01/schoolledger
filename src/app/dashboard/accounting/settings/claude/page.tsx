"use client";

import { useCallback, useEffect, useState } from "react";
import { useOrg } from "../../../OrgContext";
import { Button, Card, PageHeader } from "@/components/ui";
import { SITE_URL } from "@/lib/site";

// Settings > Claude (docs/PLAN.md "Claude connector"). Owners/admins
// switch the connector on for their school (off by default), get the
// address to paste into Claude, and see/disconnect each connection.
// Switching it off cuts every connection straight away.

const CONNECTOR_URL = `${SITE_URL}/api/mcp`;

type Connection = { id: string; app: string; person: string; connectedAt: string; lastUsedAt: string | null };
type ConnectorState = { enabled: boolean; activeConnections: number; connections: Connection[] };

function when(iso: string | null) {
  if (!iso) return "not yet";
  return new Date(iso).toLocaleString("en-ZA", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function ClaudeSettingsPage() {
  const { organizationId, role } = useOrg();
  const isAdmin = role === "ADMIN";
  const [state, setState] = useState<ConnectorState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/organizations/${organizationId}/connector`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error ?? "Couldn't load this page.");
      return;
    }
    setState(data);
  }, [organizationId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data load on mount
    if (isAdmin) load();
  }, [isAdmin, load]);

  async function setEnabled(enabled: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/organizations/${organizationId}/connector`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "That didn't save. Please try again.");
        return;
      }
      setState(data);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect(id: string) {
    if (!confirm("Disconnect this connection? Claude will need to be connected again to use Crechely.")) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/organizations/${organizationId}/connector/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "That didn't work. Please try again.");
        return;
      }
      setState(data);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(CONNECTOR_URL);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (!isAdmin) {
    return (
      <div className="animate-in max-w-3xl">
        <PageHeader title="Claude" />
        <Card className="p-4 text-sm text-muted-foreground">Only owners and admins can manage the Claude connector.</Card>
      </div>
    );
  }

  return (
    <div className="animate-in max-w-3xl">
      <PageHeader
        title="Claude"
        description="Connect your own Claude account to Crechely, so you can ask Claude about your school and, later, have it record things for you."
      />

      <Card className="mb-6 p-4">
        {state === null ? (
          <p className="text-sm text-muted-foreground">{error ?? "Loading…"}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  Claude connector is {state.enabled ? "on" : "off"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {state.enabled
                    ? `${state.activeConnections} active connection${state.activeConnections === 1 ? "" : "s"}. Switching it off disconnects all of them straight away.`
                    : "Nobody can connect Claude to this school while it's off."}
                </p>
              </div>
              <Button
                variant={state.enabled ? "secondary" : "primary"}
                disabled={busy}
                onClick={() => setEnabled(!state.enabled)}
              >
                {state.enabled ? "Switch off" : "Switch on"}
              </Button>
            </div>
            {error && <p className="mt-3 text-sm text-danger">{error}</p>}
          </>
        )}
      </Card>

      {state && state.connections.length > 0 && (
        <Card className="mb-6 p-4 text-sm text-foreground">
          <p className="font-medium">Connected apps</p>
          <ul className="mt-2 divide-y divide-border">
            {state.connections.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <p>
                    {c.app} <span className="text-muted-foreground">· {c.person}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Connected {when(c.connectedAt)} · last used {when(c.lastUsedAt)}
                  </p>
                </div>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => disconnect(c.id)}>
                  Disconnect
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {state?.enabled && (
        <Card className="mb-6 p-4 text-sm text-foreground">
          <p className="font-medium">How to connect</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>In Claude, open Settings &gt; Connectors and choose &quot;Add custom connector&quot;.</li>
            <li>Name it Crechely and paste this address:</li>
          </ol>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="rounded-md border border-border bg-background px-2 py-1 text-xs">{CONNECTOR_URL}</code>
            <Button variant="secondary" size="sm" onClick={copy}>
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <ol start={3} className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>Click Connect, sign in to Crechely, pick this school and click Allow.</li>
          </ol>
          <p className="mt-3 text-xs text-muted-foreground">
            Only owners and admins can connect. Claude sees what you see in Crechely, and what it shows you is sent
            to your Claude account. Anything it records appears in the activity log under your name, via Claude.
          </p>
        </Card>
      )}
    </div>
  );
}
