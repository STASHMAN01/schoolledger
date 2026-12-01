// Claude connector: who a connector request acts as, for the duration of
// one tool call (docs/PLAN.md "Claude connector", full admin access).
//
// /api/mcp authenticates the bearer token, then runs a tool inside
// runAsConnector(). The tool calls the app's own API route handlers
// in-process, and requireMembership (src/lib/tenant.ts) takes the user
// from here instead of a session cookie -- so every rule, permission and
// activity-log entry is exactly what the app does when the admin clicks.
//
// Only /api/mcp sets this, and only after a valid token; nothing an
// outside request sends can set it (it isn't a header or cookie).

import { AsyncLocalStorage } from "node:async_hooks";

export type ConnectorActor = {
  userId: string;
  organizationId: string;
  // The method/path of the API call being made, standing in for the
  // middleware-set headers (read-only mode, teacher allowlist).
  method: string;
  path: string;
};

const storage = new AsyncLocalStorage<ConnectorActor>();

export function runAsConnector<T>(actor: ConnectorActor, fn: () => Promise<T>): Promise<T> {
  return storage.run(actor, fn);
}

export function currentConnectorActor(): ConnectorActor | undefined {
  return storage.getStore();
}
