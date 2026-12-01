// Claude connector tools (docs/PLAN.md "Claude connector"). Step 1 ships
// only connection_info, so the sign-in can be tested end to end from
// claude.ai; the read tools come in step 2 and record_payment in step 3.
// Every tool acts as ctx.userId in ctx.organizationId and must reuse the
// same code as the app's own screens.

import type { ConnectorContext } from "./server";

export type ToolResult = {
  content: { type: "text"; text: string }[];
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
];
