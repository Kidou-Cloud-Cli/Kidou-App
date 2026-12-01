import { randomBytes } from "node:crypto";
import { getAddress, isAddress, verifyMessage } from "viem";
import type { Db } from "@kidou/core";
import { sha256Hex } from "./sign";

const TOKEN_TTL_MS = 24 * 3_600_000;
const ISSUED_MAX_AGE_MS = 5 * 60_000;
const NONCE_TTL_MS = 10 * 60_000;

/** One wallet signature in exchange for a 24 h bearer token (dashboard, HTTP MCP). Tokens are stored hashed. */
export function createTokens(db: Db, now: () => number = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS auth_tokens (hash TEXT PRIMARY KEY, address TEXT NOT NULL, exp INTEGER NOT NULL);
           CREATE TABLE IF NOT EXISTS auth_login_nonces (nonce TEXT PRIMARY KEY, exp INTEGER NOT NULL);`);

  return {
    nonce(): string {
      const n = randomBytes(16).toString("hex");
      db.prepare("INSERT INTO auth_login_nonces (nonce, exp) VALUES (?, ?)").run(n, now() + NONCE_TTL_MS);
      return n;
    },

    loginMessage(address: string, nonce: string, issuedAt: string): string {
      return `Kidou sign-in\n${getAddress(address)}\n${nonce}\n${issuedAt}`;
    },

    async login(address: string, nonce: string, issuedAt: string, signature: string): Promise<{ token: string; expiresAt: string } | null> {
      if (!isAddress(address) || !/^0x[0-9a-fA-F]+$/.test(signature)) return null;
      const iat = Date.parse(issuedAt);
      if (!Number.isFinite(iat) || Math.abs(now() - iat) > ISSUED_MAX_AGE_MS) return null;
      const ok = await verifyMessage({ address: getAddress(address), message: this.loginMessage(address, nonce, issuedAt), signature: signature as `0x${string}` }).catch(() => false);
      if (!ok) return null;
      const used = db.prepare("DELETE FROM auth_login_nonces WHERE nonce = ? AND exp >= ?").run(nonce, now());
      if (used.changes === 0) return null;
      const token = randomBytes(32).toString("base64url");
      const exp = now() + TOKEN_TTL_MS;
      db.prepare("INSERT INTO auth_tokens (hash, address, exp) VALUES (?, ?, ?)").run(sha256Hex(token), getAddress(address), exp);
      return { token, expiresAt: new Date(exp).toISOString() };
    },

    resolve(token: string): `0x${string}` | null {
      const r = db.prepare("SELECT address, exp FROM auth_tokens WHERE hash = ?").get(sha256Hex(token)) as { address: string; exp: number } | undefined;
      return r && r.exp > now() ? (r.address as `0x${string}`) : null;
    },

    logout(token: string): void {
      db.prepare("DELETE FROM auth_tokens WHERE hash = ?").run(sha256Hex(token));
    },
  };
}

export type Tokens = ReturnType<typeof createTokens>;
