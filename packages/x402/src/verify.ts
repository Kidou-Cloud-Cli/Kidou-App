import { getAddress, isAddressEqual, verifyTypedData } from "viem";
import { USDG, type Db } from "@kidou/core";
import { EIP712_DOMAIN, EIP712_TYPES, NETWORK, X402_PROXY, decodeHeader, type PaymentPayload } from "./types";

export type VerifyFail = "malformed" | "wrong_network" | "wrong_asset" | "bad_signature" | "wrong_amount" | "wrong_recipient" | "wrong_spender" | "expired" | "not_yet_valid" | "nonce_used" | "insufficient_allowance" | "insufficient_balance";
export type Verified = { ok: true; payload: PaymentPayload; payer: `0x${string}`; nonce: string };

export type ChainReads = { allowance(owner: `0x${string}`): Promise<bigint>; balance(owner: `0x${string}`): Promise<bigint> };
export type VerifyDeps = { db: Db; chain: ChainReads; now?: () => number };

const migrated = new WeakSet<object>();
export function ensurePaymentsTable(db: Db): void {
  if (migrated.has(db)) return;
  db.exec("CREATE TABLE IF NOT EXISTS payments (nonce TEXT PRIMARY KEY, payer TEXT, amount TEXT, tx_hash TEXT, path TEXT, status TEXT NOT NULL, ts TEXT NOT NULL)");
  migrated.add(db);
}

export function releaseNonce(db: Db, nonce: string) {
  db.prepare("DELETE FROM payments WHERE nonce = ? AND status = 'pending'").run(nonce);
}

export async function verifyPayment(header: string, expected: { price: bigint; payTo: string }, d: VerifyDeps): Promise<Verified | { ok: false; reason: VerifyFail }> {
  ensurePaymentsTable(d.db);
  const fail = (reason: VerifyFail) => ({ ok: false as const, reason });
  const now = d.now ?? (() => Math.floor(Date.now() / 1000));
  let p: PaymentPayload;
  try {
    p = decodeHeader(header) as PaymentPayload;
    if (!p?.payload?.permit2Authorization || !p.payload.signature) return fail("malformed");
  } catch {
    return fail("malformed");
  }
  const a = p.payload.permit2Authorization;
  try {
    if (p.accepted?.network !== NETWORK) return fail("wrong_network");
    if (!isAddressEqual(a.permitted.token as `0x${string}`, USDG)) return fail("wrong_asset");
    if (!isAddressEqual(a.spender as `0x${string}`, X402_PROXY)) return fail("wrong_spender");
    if (BigInt(a.permitted.amount) !== expected.price) return fail("wrong_amount");
    if (!isAddressEqual(a.witness.to as `0x${string}`, expected.payTo as `0x${string}`)) return fail("wrong_recipient");
    if (BigInt(a.deadline) <= BigInt(now())) return fail("expired");
    if (BigInt(a.witness.validAfter) > BigInt(now())) return fail("not_yet_valid");
  } catch {
    return fail("malformed");
  }

  const payer = getAddress(a.from);
  const valid = await verifyTypedData({
    address: payer,
    domain: EIP712_DOMAIN,
    types: EIP712_TYPES,
    primaryType: "PermitWitnessTransferFrom",
    message: {
      permitted: { token: a.permitted.token as `0x${string}`, amount: BigInt(a.permitted.amount) },
      spender: a.spender as `0x${string}`,
      nonce: BigInt(a.nonce),
      deadline: BigInt(a.deadline),
      witness: { to: a.witness.to as `0x${string}`, validAfter: BigInt(a.witness.validAfter) },
    },
    signature: p.payload.signature,
  }).catch(() => false);
  if (!valid) return fail("bad_signature");

  // Reserve the nonce before any await so two concurrent requests cannot both pass.
  const key = `${payer.toLowerCase()}:${a.nonce}`;
  const reserved = d.db.prepare("INSERT OR IGNORE INTO payments (nonce, payer, amount, path, status, ts) VALUES (?, ?, ?, ?, 'pending', ?)").run(key, payer, a.permitted.amount, "", new Date().toISOString());
  if (reserved.changes === 0) return fail("nonce_used");

  try {
    const [allowance, balance] = await Promise.all([d.chain.allowance(payer), d.chain.balance(payer)]);
    if (allowance < expected.price) { releaseNonce(d.db, key); return fail("insufficient_allowance"); }
    if (balance < expected.price) { releaseNonce(d.db, key); return fail("insufficient_balance"); }
  } catch (e) {
    releaseNonce(d.db, key);
    throw e;
  }
  return { ok: true, payload: p, payer, nonce: key };
}
