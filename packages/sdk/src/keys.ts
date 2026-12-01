import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

export const DEFAULT_KEY_PATH = join(process.env.KIDOU_HOME ?? join(homedir(), ".kidou"), "key");

/** The local wallet key: KIDOU_PRIVATE_KEY, else ~/.kidou/key (created on first use, mode 600). */
export function loadOrCreateKey(path = DEFAULT_KEY_PATH) {
  const fromEnv = process.env.KIDOU_PRIVATE_KEY;
  if (fromEnv && path === DEFAULT_KEY_PATH) return privateKeyToAccount(fromEnv as `0x${string}`);
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, generatePrivateKey() + "\n", { mode: 0o600 });
    try { chmodSync(path, 0o600); } catch { /* windows */ }
  }
  return privateKeyToAccount(readFileSync(path, "utf8").trim() as `0x${string}`);
}
