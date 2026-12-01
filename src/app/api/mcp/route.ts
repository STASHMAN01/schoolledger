import { NextResponse } from "next/server";
import { authenticateConnector, connectorIssuer, type ConnectorContext } from "@/lib/connector/server";
import { TOOLS } from "@/lib/connector/tools";

// MCP server for the Claude connector (docs/PLAN.md "Claude connector").
// Streamable HTTP, stateless: each POST carries one JSON-RPC message (or a
// batch) and gets a plain JSON reply; no server-sent event stream, no
// session id. Every request must carry a valid connector access token.

export const dynamic = "force-dynamic";

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const DEFAULT_VERSION = "2025-06-18";

type JsonRpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

function unauthorized(req: Request) {
  const issuer = connectorIssuer(req);
  return NextResponse.json(
    { error: "invalid_token", error_description: "Sign in to Crechely from Claude's connector settings." },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/api/mcp"`,
      },
    }
  );
}

const result = (id: JsonRpcRequest["id"], value: unknown) => ({ jsonrpc: "2.0", id, result: value });
const rpcError = (id: JsonRpcRequest["id"], code: number, message: string) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message },
});

async function handle(msg: JsonRpcRequest, ctx: ConnectorContext) {
  const id = msg.id;
  const isNotification = id === undefined;
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return isNotification ? null : rpcError(id, -32600, "Invalid request");
  }
  if (isNotification) return null; // notifications/initialized etc.: nothing to send back

  switch (msg.method) {
    case "initialize": {
      const requested = typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "";
      return result(id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : DEFAULT_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "crechely", title: "Crechely", version: "0.1.0" },
        instructions:
          `You are connected to the Crechely account of ${ctx.organizationName}, acting as ${ctx.userName}. ` +
          "Crechely is the school's record. Never guess a child or an amount: if a lookup is unclear, ask the user. " +
          "Amounts are in rand. Dates are YYYY-MM-DD in South African time. " +
          "Recording a bank payment: match_payment first; if it's clear, tell the user the child and amount and " +
          "get a yes, then record_payment; if not clear, ask which child. " +
          "Adding or changing a child: show the user every detail you'll save and get a yes first. " +
          "Files (photos, scans) can't be sent through this connector: use create_upload_link. " +
          "Beyond the dedicated tools, list_actions shows everything else an admin can do (events, payment types, " +
          "guardians, documents, attendance, reports, medicine, lesson plans, settings, team...), run with do_action. " +
          "Anything that changes data or sends email needs the user's yes first.",
      });
    }
    case "ping":
      return result(id, {});
    case "tools/list":
      return result(id, {
        tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({
          name,
          title,
          description,
          inputSchema,
          ...(annotations ? { annotations } : {}),
        })),
      });
    case "tools/call": {
      const name = msg.params?.name;
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${String(name)}`);
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        return result(id, await tool.run(ctx, args));
      } catch (err) {
        console.error("[mcp] tool failed", tool.name, err);
        return result(id, { content: [{ type: "text", text: "Crechely couldn't do that just now. Please try again." }], isError: true });
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function POST(req: Request) {
  const ctx = await authenticateConnector(req);
  if (!ctx) return unauthorized(req);

  const body = await req.json().catch(() => undefined);
  if (body === undefined) return NextResponse.json(rpcError(null, -32700, "Parse error"), { status: 400 });

  const messages: JsonRpcRequest[] = Array.isArray(body) ? body : [body];
  const replies = (await Promise.all(messages.map((m) => handle(m ?? {}, ctx)))).filter((r) => r !== null);
  if (replies.length === 0) return new NextResponse(null, { status: 202 });
  return NextResponse.json(Array.isArray(body) ? replies : replies[0], { headers: { "Cache-Control": "no-store" } });
}

// No server-to-client stream and no sessions in this stateless server.
export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
export function DELETE() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
