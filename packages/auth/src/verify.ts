import { getAddress, isAddress, verifyMessage } from "viem";
import type { Db } from "@kidou/core";
import { HEADERS, canonicalMessage } from "./sign";

const WINDOW_MS = 60_000;
const NONCE_KEEP_MS = 120_000;

export type VerifyResult = { ok: true; address: `0x${string}` } | { ok: false; reason: "missing" | "expired" | "nonce_used" | "bad_signature" };

export function createVerifier(db: Db, now: () => number = Date.now) {
  db.exec("CREATE TABLE IF NOT EXISTS auth_nonces (nonce TEXT PRIMARY KEY, exp INTEGER NOT NULL)");
  const reserve = db.prepare("INSERT OR IGNORE INTO auth_nonces (nonce, exp) VALUES (?, ?)");
  const sweep = db.prepare("DELETE FROM auth_nonces WHERE exp < ?");

  return {
    async verify(headers: Record<string, string | undefined>, method: string, path: string, body: string): Promise<VerifyResult> {
      const get = (k: string) => headers[k] ?? headers[k.toLowerCase()];
      const address = get(HEADERS.address), ts = get(HEADERS.ts), nonce = get(HEADERS.nonce), sig = get(HEADERS.sig);
      if (!address || !ts || !nonce || !sig || !isAddress(address) || !/^\d+$/.test(ts) || !/^0x[0-9a-fA-F]+$/.test(sig)) return { ok: false, reason: "missing" };
      if (Math.abs(now() - Number(ts)) > WINDOW_MS) return { ok: false, reason: "expired" };
      const valid = await verifyMessage({ address: getAddress(address), message: canonicalMessage(method, path, ts, nonce, body), signature: sig as `0x${string}` }).catch(() => false);
      if (!valid) return { ok: false, reason: "bad_signature" };
      sweep.run(now());
      if (reserve.run(`${address.toLowerCase()}:${nonce}`, now() + NONCE_KEEP_MS).changes === 0) return { ok: false, reason: "nonce_used" };
      return { ok: true, address: getAddress(address) };
    },
  };
}

export type Verifier = ReturnType<typeof createVerifier>;
