import type { MiddlewareHandler } from "hono";
import type { Tokens } from "./tokens";
import type { Verifier } from "./verify";

export type AuthEnv = { Variables: { address: `0x${string}` } };

/** Signed request (SDK/CLI) or Bearer sign-in token (dashboard, HTTP MCP); sets c.var.address. */
export function requireAccount(verifier: Verifier, tokens: Tokens): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const bearer = c.req.header("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (bearer) {
      const address = tokens.resolve(bearer);
      if (!address) return c.json({ error: "invalid_token" }, 401);
      c.set("address", address);
      return next();
    }
    const body = ["GET", "HEAD"].includes(c.req.method) ? "" : await c.req.raw.clone().text();
    const headers = c.req.header();
    const r = await verifier.verify(headers, c.req.method, new URL(c.req.url).pathname, body);
    if (!r.ok) return c.json({ error: `auth_${r.reason}` }, 401);
    c.set("address", r.address);
    return next();
  };
}
