import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { privateKeyToAccount } from "viem/accounts";
import { openDb } from "@kidou/core";
import { encodeHeader, paymentRequirements, reconcilePayments, SettlementPending, signPayment, x402Middleware } from "../src";

const payer = privateKeyToAccount(("0x" + "ab".repeat(32)) as `0x${string}`);
const PAY_TO = "0x00000000000000000000000000000000000000aa";
const NOW = 1_800_000_000;

describe("slow settlement (item 8)", () => {
  it("answers 202 pending, keeps the nonce, and credits once the transaction is confirmed", async () => {
    const db = openDb(":memory:");
    const onSettled = vi.fn(async () => {});
    const app = new Hono();
    app.use("/paid", x402Middleware({ price: () => 10_000n, payTo: PAY_TO, db, chain: { allowance: async () => 10n ** 12n, balance: async () => 10n ** 12n }, now: () => NOW, settle: async () => { throw new SettlementPending("0xslow"); }, onSettled }));
    app.post("/paid", (c) => c.json({ ok: true }));
    const req = paymentRequirements({ price: 10_000n, payTo: PAY_TO });
    const res = await app.request("/paid", { method: "POST", headers: { "payment-signature": encodeHeader(await signPayment(payer, req, { nonce: 5n, deadline: NOW + 60, validAfter: NOW - 1 })) } });
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ status: "pending", tx: "0xslow" });
    expect(db.prepare("SELECT status, tx_hash FROM payments").get()).toEqual({ status: "submitted", tx_hash: "0xslow" });

    const credit = vi.fn();
    await reconcilePayments(db, async () => "success", credit);
    expect(credit).toHaveBeenCalledWith(payer.address, 10_000n, "0xslow");
    expect(db.prepare("SELECT status FROM payments").get()).toEqual({ status: "settled" });
    await reconcilePayments(db, async () => "success", credit);
    expect(credit).toHaveBeenCalledTimes(1);
  });

  it("frees the nonce when the pending transaction reverted", async () => {
    const db = openDb(":memory:");
    db.exec("CREATE TABLE IF NOT EXISTS payments (nonce TEXT PRIMARY KEY, payer TEXT, amount TEXT, tx_hash TEXT, path TEXT, status TEXT NOT NULL, ts TEXT NOT NULL)");
    db.prepare("INSERT INTO payments VALUES ('k', ?, '10000', '0xbad', '/x', 'submitted', 't')").run(payer.address);
    await reconcilePayments(db, async () => "reverted", vi.fn());
    expect(db.prepare("SELECT COUNT(*) n FROM payments").get()).toEqual({ n: 0 });
  });
});
