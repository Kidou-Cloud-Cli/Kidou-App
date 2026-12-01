import { createHash, randomBytes } from "node:crypto";
import type { LocalAccount } from "viem";

export const HEADERS = { address: "x-kidou-address", ts: "x-kidou-ts", nonce: "x-kidou-nonce", sig: "x-kidou-sig" } as const;

export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

export function canonicalMessage(method: string, path: string, ts: string, nonce: string, body: string): string {
  return `KIDOU\n${method.toUpperCase()}\n${path}\n${ts}\n${nonce}\n${sha256Hex(body)}`;
}

export async function signRequest(
  account: Pick<LocalAccount, "address" | "signMessage">,
  req: { method: string; path: string; body?: string },
  now: () => number = Date.now,
): Promise<Record<string, string>> {
  const ts = String(now());
  const nonce = randomBytes(16).toString("hex");
  const sig = await account.signMessage({ message: canonicalMessage(req.method, req.path, ts, nonce, req.body ?? "") });
  return { [HEADERS.address]: account.address, [HEADERS.ts]: ts, [HEADERS.nonce]: nonce, [HEADERS.sig]: sig };
}
