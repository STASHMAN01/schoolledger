import { NextResponse } from "next/server";
import { connectorIssuer, protectedResourceMetadata } from "@/lib/connector/server";

// OAuth protected resource metadata (RFC 9728) for /api/mcp. Served at the
// root and at /.well-known/oauth-protected-resource/api/mcp (re-export),
// because MCP clients try the path-specific address first.
export function GET(req: Request) {
  return NextResponse.json(protectedResourceMetadata(connectorIssuer(req)), {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
}
