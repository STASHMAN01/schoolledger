// Claude connector: list_actions / describe_action / do_action expose the
// admin action catalogue (actions.ts); create_upload_link makes one-time
// upload links for documents and photos (uploadLink.ts).

import { z } from "zod";
import { db } from "@/lib/db";
import { DOCUMENT_TYPES, DOCUMENT_TYPE_KEYS } from "@/lib/documents";
import { ACTIONS, bodyJsonSchema, findAction, type Action } from "./actions";
import { apiBase, callRoute, routePath, tidyForClaude } from "./callRoute";
import { UPLOAD_LINK_TTL_MS, createUploadToken } from "./uploadLink";
import type { ConnectorTool, ToolResult } from "./tools";

const MAX_REPLY_CHARS = 60_000;

function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}
function ok(data: Record<string, unknown>): ToolResult {
  let text = JSON.stringify(data, null, 2);
  if (text.length > MAX_REPLY_CHARS) text = `${text.slice(0, MAX_REPLY_CHARS)}\n… (cut short: ask for less, e.g. one class or a date)`;
  return { content: [{ type: "text", text }], structuredContent: data };
}

const pathParams = (a: Action) => Array.from(a.route.matchAll(/\{(\w+)\}/g), (m) => m[1]);
const needsOk = (a: Action) => a.kind === "write" || a.kind === "email";

const listActions: ConnectorTool = {
  name: "list_actions",
  title: "What else Claude can do in Crechely",
  description:
    "Lists every other admin action available through do_action (accounting, children & admissions, classes, " +
    "centre, settings & team, trash), beyond the dedicated tools. Call describe_action for an action's exact fields.",
  inputSchema: {
    type: "object",
    properties: { area: { type: "string", description: "Only this area, e.g. 'Accounting'." } },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: async (_ctx, args) => {
    const area = typeof args.area === "string" ? args.area.toLowerCase() : "";
    const list = ACTIONS.filter((a) => !area || a.area.toLowerCase().includes(area));
    const areas: Record<string, unknown[]> = {};
    for (const a of list) {
      (areas[a.area] ??= []).push({
        id: a.id,
        what: a.title,
        ...(pathParams(a).length ? { needs: pathParams(a) } : {}),
        ...(needsOk(a) ? { needsUserOk: true } : {}),
        ...(a.kind === "email" ? { sendsEmail: true } : {}),
        ...(a.kind === "link" ? { givesLink: true } : {}),
      });
    }
    return ok({
      howTo: "describe_action(id) for fields, then do_action. Anything marked needsUserOk: tell the user exactly what will happen and get a yes first, then pass confirmedByUser: true.",
      notHere: "Deleting children, classes or payments, approving deletions, the school's Crechely subscription, deleting the school, the backup download, and full ID numbers are done in the app.",
      areas,
    });
  },
};

const describeAction: ConnectorTool = {
  name: "describe_action",
  title: "Fields for an action",
  description: "The exact path parameters, query options and body fields for one action from list_actions.",
  inputSchema: {
    type: "object",
    properties: { action: { type: "string", description: "Action id from list_actions." } },
    required: ["action"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: async (_ctx, args) => {
    const a = findAction(String(args.action ?? ""));
    if (!a) return fail("Unknown action. Use list_actions.");
    return ok({
      id: a.id,
      what: a.title,
      kind: a.kind,
      params: pathParams(a),
      ...(a.query ? { query: a.query } : {}),
      ...(a.body ? { body: bodyJsonSchema(a) ?? "see notes" } : {}),
      ...(a.notes ? { notes: a.notes } : {}),
      needsUserOk: needsOk(a),
    });
  },
};

const doSchema = z.object({
  action: z.string(),
  params: z.record(z.string(), z.string()).optional(),
  query: z.record(z.string(), z.string()).optional(),
  body: z.record(z.string(), z.unknown()).optional(),
  confirmedByUser: z.boolean().optional(),
});

const doAction: ConnectorTool = {
  name: "do_action",
  title: "Do an admin action",
  description:
    "Runs one action from list_actions exactly as the Crechely app does it (same checks, same activity log). " +
    "params fill the {placeholders} (e.g. childId), query/body as in describe_action. For anything that changes " +
    "data or sends email: first tell the user exactly what will happen (and to whom), get a yes, then pass " +
    "confirmedByUser: true. 'link' actions return a Crechely link to open while signed in.",
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string" },
      params: { type: "object", additionalProperties: { type: "string" } },
      query: { type: "object", additionalProperties: { type: "string" } },
      body: { type: "object" },
      confirmedByUser: { type: "boolean" },
    },
    required: ["action"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  run: async (ctx, args) => {
    const parsed = doSchema.safeParse(args);
    if (!parsed.success) return fail("Give action, and params/query/body as objects.");
    const { action: id, params = {}, query = {}, body, confirmedByUser } = parsed.data;
    const a = findAction(id);
    if (!a) return fail(`Unknown action "${id}". Use list_actions.`);

    const missing = pathParams(a).filter((p) => !params[p]);
    if (missing.length) return fail(`Missing params: ${missing.join(", ")}.`);

    if (a.kind === "link") {
      const url = new URL(routePath(ctx.organizationId, a.route, params), apiBase());
      for (const [k, v] of Object.entries(query)) if (v) url.searchParams.set(k, v);
      return ok({ link: url.toString(), note: "Opens in Crechely while signed in (PDF/CSV)." });
    }
    if (needsOk(a) && confirmedByUser !== true) {
      return fail(
        a.kind === "email"
          ? "This sends email. Tell the user who will get what, get a yes, then call again with confirmedByUser: true."
          : "This changes Crechely. Tell the user exactly what will change, get a yes, then call again with confirmedByUser: true."
      );
    }
    if (!a.handler) return fail("This action isn't available.");

    const res = await callRoute(ctx, a.handler, a.method, a.route, params, { query, body: body ?? (a.method === "GET" ? undefined : {}) });
    const data = tidyForClaude(res.data) as Record<string, unknown> | null;
    if (res.status >= 400) {
      const issues = (data?.issues as { fieldErrors?: unknown; formErrors?: unknown } | undefined) ?? undefined;
      return fail(`${String(data?.error ?? `Failed (${res.status})`)}${issues ? ` ${JSON.stringify(issues)}` : ""}`);
    }
    return ok({ done: true, action: a.id, result: data ?? null });
  },
};

const uploadSchema = z.object({
  childId: z.string().min(1),
  what: z.enum(["document", "photo"]),
  documentType: z.enum(DOCUMENT_TYPE_KEYS as [string, ...string[]]).optional(),
  guardianId: z.string().optional(),
});

const createUploadLink: ConnectorTool = {
  name: "create_upload_link",
  title: "Upload link for a document or photo",
  description:
    "Files can't be sent through this connector. For a child's document (birth certificate, clinic card, parent ID...) " +
    "or profile photo, this makes a one-time link (valid 30 minutes) that opens the right upload in Crechely; the user " +
    "picks the file there. Document types: " +
    DOCUMENT_TYPES.map((d) => `${d.type} (${d.label})`).join(", ") +
    ". For a parent's ID, pass guardianId (list_guardians).",
  inputSchema: {
    type: "object",
    properties: {
      childId: { type: "string" },
      what: { type: "string", enum: ["document", "photo"] },
      documentType: { type: "string", enum: DOCUMENT_TYPE_KEYS },
      guardianId: { type: "string" },
    },
    required: ["childId", "what"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  run: async (ctx, args) => {
    const parsed = uploadSchema.safeParse(args);
    if (!parsed.success) return fail("Give childId, what (document|photo) and, for a document, documentType.");
    const p = parsed.data;
    const child = await db.child.findFirst({
      where: { id: p.childId, organizationId: ctx.organizationId, deletedAt: null },
      select: { firstName: true, lastName: true, photoConsentGiven: true },
    });
    if (!child) return fail("No child with that id. Use find_children.");
    if (p.what === "photo" && !child.photoConsentGiven) {
      return fail("This child has no photo consent on file, so a photo can't be saved. Tick consent on the child's profile first.");
    }
    if (p.what === "document" && !p.documentType) return fail("Which document type?");
    if (p.guardianId) {
      const g = await db.guardian.findFirst({ where: { id: p.guardianId, childId: p.childId, organizationId: ctx.organizationId }, select: { id: true } });
      if (!g) return fail("That guardian isn't one of this child's. Use list_guardians.");
    }
    const token = createUploadToken({
      o: ctx.organizationId,
      u: ctx.userId,
      c: p.childId,
      k: p.what,
      ...(p.what === "document" ? { t: p.documentType } : {}),
      ...(p.guardianId ? { g: p.guardianId } : {}),
    });
    return ok({
      link: `${apiBase()}/upload/${token}`,
      for: `${child.firstName} ${child.lastName}`,
      upload: p.what === "photo" ? "Profile photo" : DOCUMENT_TYPES.find((d) => d.type === p.documentType)?.label,
      validForMinutes: UPLOAD_LINK_TTL_MS / 60_000,
    });
  },
};

export const ACTION_TOOLS: ConnectorTool[] = [listActions, describeAction, doAction, createUploadLink];
