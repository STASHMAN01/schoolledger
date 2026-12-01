// Claude connector: run one of the app's own API route handlers
// in-process, as the connected owner/admin (src/lib/connector/actor.ts).
// The handler does its usual checks (requireMembership, permissions,
// read-only mode, validation) and writes its usual activity-log entries.

import { NextRequest } from "next/server";
import { SITE_URL } from "@/lib/site";
import { runAsConnector } from "./actor";
import type { ConnectorContext } from "./server";

type Actor = Pick<ConnectorContext, "userId" | "organizationId">;

export type RouteHandler = (
  req: NextRequest,
  ctx: { params: Promise<Record<string, string>> }
) => Promise<Response>;

export function apiBase(): string {
  return (process.env.AUTH_URL ?? SITE_URL).replace(/\/+$/, "");
}

/** "/children/{childId}/guardians" + {childId: "c1"} -> "/api/organizations/<org>/children/c1/guardians". */
export function routePath(organizationId: string, template: string, params: Record<string, string>): string {
  const filled = template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = params[k];
    if (!v) throw new Error(`Missing ${k}.`);
    return encodeURIComponent(v);
  });
  return `/api/organizations/${organizationId}${filled}`;
}

export async function callRoute(
  ctx: Actor,
  handler: RouteHandler,
  method: string,
  template: string,
  params: Record<string, string>,
  options: { query?: Record<string, string>; body?: unknown } = {}
): Promise<{ status: number; data: unknown; contentType: string }> {
  const path = routePath(ctx.organizationId, template, params);
  const url = new URL(path, apiBase());
  for (const [k, v] of Object.entries(options.query ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, v);

  const hasBody = method !== "GET" && method !== "HEAD" && options.body !== undefined;
  const req = new NextRequest(url, {
    method,
    headers: hasBody ? { "content-type": "application/json" } : undefined,
    body: hasBody ? JSON.stringify(options.body) : undefined,
  });

  const res = await runAsConnector(
    { userId: ctx.userId, organizationId: ctx.organizationId, method, path },
    () => handler(req, { params: Promise.resolve({ organizationId: ctx.organizationId, ...params }) })
  );
  const contentType = res.headers.get("content-type") ?? "";
  const data = contentType.includes("application/json") ? await res.json().catch(() => null) : null;
  return { status: res.status, data, contentType };
}

/**
 * Keeps a route's JSON reply small and safe to hand to Claude: embedded
 * files (data: URLs, e.g. photos stored in a row) become "[file]", and a
 * very long reply is cut down.
 */
export function tidyForClaude(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.startsWith("data:") && value.length > 200 ? "[file]" : value;
  if (depth > 12 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => tidyForClaude(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, tidyForClaude(v, depth + 1)]));
}
