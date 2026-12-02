// Claude connector tools (docs/PLAN.md "Claude connector"): connection_info
// (step 1), the read tools in readTools.ts (step 2), match/record payment
// in paymentTools.ts (step 3), add/update child in childTools.ts (step 6).
// Every tool acts as ctx.userId in ctx.organizationId and must reuse the
// same code as the app's own screens.

import type { ConnectorContext } from "./server";
import { READ_TOOLS } from "./readTools";
import { PAYMENT_TOOLS } from "./paymentTools";
import { CHILD_TOOLS } from "./childTools";
import { ACTION_TOOLS } from "./actionTools";
import { createDirectUploadTool, uploadDocumentTool } from "./documentTool";

export type ToolContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export type ToolResult = {
  content: ToolContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

export type ConnectorTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
  run: (ctx: ConnectorContext, args: Record<string, unknown>) => Promise<ToolResult>;
};

export const TOOLS: ConnectorTool[] = [
  {
    name: "connection_info",
    title: "Connection info",
    description: "Which Crechely school this connection is for, and which person it acts as.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    run: async (ctx) => {
      const data = { school: ctx.organizationName, actingAs: ctx.userName, role: "Owner/admin" };
      return {
        content: [{ type: "text", text: `Connected to ${data.school} as ${data.actingAs} (${data.role}).` }],
        structuredContent: data,
      };
    },
  },
  ...READ_TOOLS,
  ...PAYMENT_TOOLS,
  ...CHILD_TOOLS,
  ...ACTION_TOOLS,
  uploadDocumentTool,
  createDirectUploadTool,
];
