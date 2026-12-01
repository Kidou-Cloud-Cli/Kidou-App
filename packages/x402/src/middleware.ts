import type { Context, MiddlewareHandler } from "hono";
import type { Db } from "@kidou/core";
import { NETWORK, encodeHeader, paymentRequirements } from "./types";
import { releaseNonce, verifyPayment, type ChainReads, type Verified } from "./verify";
import { SettlementPending } from "./pending";

export type Settle = (v: Verified) => Promise<{ txHash: `0x${string}` }>;

export type X402Options = {
  price: (c: Context) => bigint;
  payTo: string;
  db: Db;
  chain: ChainReads;
  settle: Settle;
  now?: () => number;
  log?: (m: string) => void;
  /** Runs after a successful settlement; may return a Response that replaces the handler's. */
  onSettled?: (info: { payer: `0x${string}`; amount: bigint; txHash: `0x${string}` }, c: Context) => Promise<Response | void> | Response | void;
};

export function x402Middleware(o: X402Options): MiddlewareHandler {
  return async (c, next) => {
    const price = o.price(c);
    const req = paymentRequirements({ price, payTo: o.payTo, resource: c.req.url });
    const challenge = (error: string) => {
      c.header("payment-required", encodeHeader({ x402Version: 2, error, resource: c.req.url, accepts: [req] }));
      return c.json({ error, accepts: [req] }, 402);
    };

    const header = c.req.header("payment-signature");
    if (!header) return challenge("payment_required");
    const v = await verifyPayment(header, { price, payTo: o.payTo }, { db: o.db, chain: o.chain, now: o.now });
    if (!v.ok) return challenge(v.reason);

    await next();
    if (c.res.status >= 400) {
      releaseNonce(o.db, v.nonce);
      return;
    }
    try {
      const { txHash } = await o.settle(v);
      o.db.prepare("UPDATE payments SET status = 'settled', tx_hash = ?, path = ? WHERE nonce = ?").run(txHash, c.req.path, v.nonce);
      const replaced = await o.onSettled?.({ payer: v.payer, amount: price, txHash }, c);
      if (replaced) { c.res = undefined as unknown as Response; c.res = replaced; }
      c.res.headers.set("payment-response", encodeHeader({ success: true, transaction: txHash, network: NETWORK, payer: v.payer }));
    } catch (e) {
      if (e instanceof SettlementPending) {
        // Sent but not confirmed yet: keep the nonce reserved; reconcilePayments credits it once it confirms.
        o.db.prepare("UPDATE payments SET status = 'submitted', tx_hash = ?, path = ? WHERE nonce = ?").run(e.txHash, c.req.path, v.nonce);
        c.res = undefined as unknown as Response;
        c.res = c.json({ status: "pending", tx: e.txHash, note: "Payment sent; it will be credited to your balance when it confirms." }, 202);
        return;
      }
      releaseNonce(o.db, v.nonce);
      o.log?.(`settlement failed: ${(e as Error).message}`);
      c.res = undefined as unknown as Response; // drop the paid response
      c.res = c.json({ error: "settlement_failed" }, 402);
    }
  };
}
