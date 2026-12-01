import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { privateKeyToAccount } from "viem/accounts";
import { openDb, USDG } from "@kidou/core";
import { X402_PROXY, decodeHeader, encodeHeader, paymentRequirements, signPayment, verifyPayment, x402Middleware } from "../src";

const payer = privateKeyToAccount(("0x" + "ab".repeat(32)) as `0x${string}`);
const PAY_TO = "0x00000000000000000000000000000000000000aa" as const;
const PRICE = 10_000n;
const NOW = 1_800_000_000;
const req = paymentRequirements({ price: PRICE, payTo: PAY_TO, resource: "https://vigil.test/v1/risk/x" });

const chain = (allowance = 10n ** 12n, balance = 10n ** 12n) => ({ allowance: vi.fn(async () => allowance), balance: vi.fn(async () => balance) });

async function header(over: { amount?: bigint; to?: `0x${string}`; deadline?: number; nonce?: bigint } = {}) {
  const payload = await signPayment(payer, req, { amount: over.amount, to: over.to, deadline: over.deadline ?? NOW + 300, nonce: over.nonce ?? 7n, validAfter: NOW - 10 });
  return encodeHeader(payload);
}

const expected = { price: PRICE, payTo: PAY_TO };

describe("verifyPayment", () => {
  it("accepts a correctly signed Permit2 witness transfer to payTo", async () => {
    const r = await verifyPayment(await header(), expected, { db: openDb(":memory:"), chain: chain(), now: () => NOW });
    expect(r).toMatchObject({ ok: true, payer: payer.address });
  });

  it("rejects the wrong amount, the wrong recipient, an expired deadline", async () => {
    const deps = () => ({ db: openDb(":memory:"), chain: chain(), now: () => NOW });
    expect(await verifyPayment(await header({ amount: 9_999n }), expected, deps())).toMatchObject({ ok: false, reason: "wrong_amount" });
    expect(await verifyPayment(await header({ to: "0x00000000000000000000000000000000000000bb" }), expected, deps())).toMatchObject({ ok: false, reason: "wrong_recipient" });
    expect(await verifyPayment(await header({ deadline: NOW - 1 }), expected, deps())).toMatchObject({ ok: false, reason: "expired" });
  });

  it("rejects a signature that does not match the payer", async () => {
    const h = decodeHeader(await header()) as any;
    h.payload.permit2Authorization.from = "0x00000000000000000000000000000000000000cc";
    expect(await verifyPayment(encodeHeader(h), expected, { db: openDb(":memory:"), chain: chain(), now: () => NOW })).toMatchObject({ ok: false, reason: "bad_signature" });
  });

  it("serves a nonce once: a replay, or two concurrent requests with one nonce, get nonce_used", async () => {
    const db = openDb(":memory:");
    const h = await header({ nonce: 42n });
    const both = await Promise.all([verifyPayment(h, expected, { db, chain: chain(), now: () => NOW }), verifyPayment(h, expected, { db, chain: chain(), now: () => NOW })]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toMatchObject({ reason: "nonce_used" });
    expect(await verifyPayment(h, expected, { db, chain: chain(), now: () => NOW })).toMatchObject({ ok: false, reason: "nonce_used" });
  });

  it("rejects when the payer has not approved Permit2 or lacks balance", async () => {
    expect(await verifyPayment(await header(), expected, { db: openDb(":memory:"), chain: chain(0n), now: () => NOW })).toMatchObject({ ok: false, reason: "insufficient_allowance" });
    expect(await verifyPayment(await header({ nonce: 8n }), expected, { db: openDb(":memory:"), chain: chain(10n ** 12n, 1n), now: () => NOW })).toMatchObject({ ok: false, reason: "insufficient_balance" });
  });
});

describe("x402Middleware", () => {
  function app(settle = vi.fn(async () => ({ txHash: "0xfeed" as `0x${string}` })), handlerOk = true) {
    const db = openDb(":memory:");
    const a = new Hono();
    a.use("/paid", x402Middleware({ price: () => PRICE, payTo: PAY_TO, db, chain: chain(), settle, now: () => NOW }));
    a.get("/paid", (c) => (handlerOk ? c.json({ data: 1 }) : c.json({ error: "boom" }, 500)));
    return { a, db, settle };
  }

  it("answers 402 with a PAYMENT-REQUIRED header for eip155:4663 and USDG when no payment is sent", async () => {
    const res = await app().a.request("/paid");
    expect(res.status).toBe(402);
    const body = decodeHeader(res.headers.get("payment-required")!) as any;
    expect(body.x402Version).toBe(2);
    expect(body.accepts[0]).toMatchObject({ scheme: "exact", network: "eip155:4663", asset: USDG, payTo: PAY_TO, amount: "10000", extra: { assetTransferMethod: "permit2" } });
  });

  it("serves and settles a valid payment, returning PAYMENT-RESPONSE with the tx hash", async () => {
    const { a, settle } = app();
    const res = await a.request("/paid", { headers: { "payment-signature": await header({ nonce: 1n }) } });
    expect(res.status).toBe(200);
    expect(settle).toHaveBeenCalledOnce();
    expect(decodeHeader(res.headers.get("payment-response")!)).toMatchObject({ success: true, transaction: "0xfeed", network: "eip155:4663" });
  });

  it("does not settle when the handler fails, and frees the nonce", async () => {
    const { a, settle, db } = app(undefined, false);
    const res = await a.request("/paid", { headers: { "payment-signature": await header({ nonce: 2n }) } });
    expect(res.status).toBe(500);
    expect(settle).not.toHaveBeenCalled();
    expect(db.prepare("SELECT COUNT(*) n FROM payments").get()).toEqual({ n: 0 });
  });

  it("returns 402 settlement_failed and frees the nonce when settlement reverts", async () => {
    const { a, db } = app(vi.fn(async () => { throw new Error("revert"); }));
    const res = await a.request("/paid", { headers: { "payment-signature": await header({ nonce: 3n }) } });
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ error: "settlement_failed" });
    expect(db.prepare("SELECT COUNT(*) n FROM payments").get()).toEqual({ n: 0 });
  });

  it("uses the x402 settlement proxy as the Permit2 spender", () => {
    expect(X402_PROXY).toBe("0x402085c248EeA27D92E8b30b2C58ed07f9E20001");
  });
});
