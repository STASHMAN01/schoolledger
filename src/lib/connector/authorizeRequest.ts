// Claude connector: validates an OAuth authorisation request. Used by the
// approval page (to decide what to show) and again by the approve/deny
// handler (which never trusts the hidden form fields on their own).

import { db } from "@/lib/db";
import { CONNECTOR_SCOPE, isValidCodeChallenge } from "./core";

export type AuthorizeParams = {
  client_id?: string;
  redirect_uri?: string;
  response_type?: string;
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  scope?: string;
};

export type AuthorizeCheck =
  // Client or redirect URI can't be trusted: show an error, never redirect.
  | { kind: "fatal"; message: string }
  // Trusted redirect, but the request itself is wrong: send the error back.
  | { kind: "redirectError"; redirectUri: string; state?: string; error: string; description: string }
  | {
      kind: "ok";
      client: { id: string; name: string };
      redirectUri: string;
      state?: string;
      codeChallenge: string;
      scope: string;
    };

export function pickAuthorizeParams(source: Record<string, string | string[] | undefined> | URLSearchParams): AuthorizeParams {
  const get = (k: string) => {
    const v = source instanceof URLSearchParams ? source.get(k) ?? undefined : source[k];
    return Array.isArray(v) ? v[0] : v;
  };
  return {
    client_id: get("client_id"),
    redirect_uri: get("redirect_uri"),
    response_type: get("response_type"),
    state: get("state"),
    code_challenge: get("code_challenge"),
    code_challenge_method: get("code_challenge_method"),
    scope: get("scope"),
  };
}

export async function checkAuthorizeRequest(p: AuthorizeParams): Promise<AuthorizeCheck> {
  if (!p.client_id) return { kind: "fatal", message: "This link is missing the app's ID." };
  const client = await db.connectorClient.findUnique({ where: { id: p.client_id } });
  if (!client) return { kind: "fatal", message: "This app isn't registered with Crechely. Try adding the connector again." };

  // Exact match only. With one registered URI it may be left out.
  const redirectUri = p.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    return { kind: "fatal", message: "This app asked to return to an address it didn't register." };
  }

  const fail = (error: string, description: string): AuthorizeCheck => ({
    kind: "redirectError",
    redirectUri,
    state: p.state,
    error,
    description,
  });
  if (p.response_type !== "code") return fail("unsupported_response_type", "Only response_type=code is supported.");
  if (!p.code_challenge || (p.code_challenge_method ?? "plain") !== "S256" || !isValidCodeChallenge(p.code_challenge)) {
    return fail("invalid_request", "PKCE with S256 is required.");
  }
  const requested = (p.scope ?? CONNECTOR_SCOPE).split(/\s+/).filter(Boolean);
  if (requested.some((s) => s !== CONNECTOR_SCOPE)) return fail("invalid_scope", `Only the "${CONNECTOR_SCOPE}" scope exists.`);

  return {
    kind: "ok",
    client: { id: client.id, name: client.name },
    redirectUri,
    state: p.state,
    codeChallenge: p.code_challenge,
    scope: CONNECTOR_SCOPE,
  };
}
