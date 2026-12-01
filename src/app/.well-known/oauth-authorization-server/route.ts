import { NextResponse } from "next/server";
import { authorizationServerMetadata, connectorIssuer } from "@/lib/connector/server";

// OAuth authorisation server metadata (RFC 8414) for the Claude connector.
export function GET(req: Request) {
  return NextResponse.json(authorizationServerMetadata(connectorIssuer(req)), {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
}
