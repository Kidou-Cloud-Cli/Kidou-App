import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { privateKeyToAccount } from "viem/accounts";
import { openDb } from "@kidou/core";
import { createTokens, createVerifier, requireAccount, signRequest, type AuthEnv } from "../src";

const acct = privateKeyToAccount(("0x" + "cd".repeat(32)) as `0x${string}`);

describe("signed requests", () => {
  it("verifies a signed request and returns the address", async () => {
    const v = createVerifier(openDb(":memory:"));
    const h = await signRequest(acct, { method: "POST", path: "/v1/sessions", body: '{"a":1}' });
    expect(await v.verify(h, "POST", "/v1/sessions", '{"a":1}')).toEqual({ ok: true, address: acct.address });
  });

  it("rejects missing headers, stale timestamps, reused nonces and changed bodies", async () => {
    let now = Date.now();
    const v = createVerifier(openDb(":memory:"), () => now);
    expect(await v.verify({}, "GET", "/x", "")).toMatchObject({ ok: false, reason: "missing" });
    const h = await signRequest(acct, { method: "GET", path: "/x" }, () => now);
    expect((await v.verify(h, "GET", "/x", "")).ok).toBe(true);
    expect(await v.verify(h, "GET", "/x", "")).toMatchObject({ ok: false, reason: "nonce_used" });
    const h2 = await signRequest(acct, { method: "POST", path: "/x", body: "a" }, () => now);
    expect(await v.verify(h2, "POST", "/x", "b")).toMatchObject({ ok: false, reason: "bad_signature" });
    const h3 = await signRequest(acct, { method: "GET", path: "/x" }, () => now);
    now += 61_000;
    expect(await v.verify(h3, "GET", "/x", "")).toMatchObject({ ok: false, reason: "expired" });
  });
});

describe("sign-in tokens", () => {
  it("logs in once with a signed message and resolves the bearer token for 24 h", async () => {
    let now = Date.UTC(2026, 10, 30, 12);
    const db = openDb(":memory:");
    const t = createTokens(db, () => now);
    const nonce = t.nonce();
    const issuedAt = new Date(now).toISOString();
    const sig = await acct.signMessage({ message: t.loginMessage(acct.address, nonce, issuedAt) });
    const r = await t.login(acct.address, nonce, issuedAt, sig);
    expect(r).not.toBeNull();
    expect(t.resolve(r!.token)).toBe(acct.address);
    expect(JSON.stringify(db.prepare("SELECT * FROM auth_tokens").all())).not.toContain(r!.token);
    now += 24 * 3_600_000 + 1;
    expect(t.resolve(r!.token)).toBeNull();
  });

  it("refuses an old issuedAt, an unknown or reused nonce, and a revoked token", async () => {
    const now = Date.UTC(2026, 10, 30, 12);
    const t = createTokens(openDb(":memory:"), () => now);
    const old = new Date(now - 6 * 60_000).toISOString();
    const n1 = t.nonce();
    expect(await t.login(acct.address, n1, old, await acct.signMessage({ message: t.loginMessage(acct.address, n1, old) }))).toBeNull();
    const iat = new Date(now).toISOString();
    expect(await t.login(acct.address, "never-issued", iat, await acct.signMessage({ message: t.loginMessage(acct.address, "never-issued", iat) }))).toBeNull();
    const n2 = t.nonce();
    const sig = await acct.signMessage({ message: t.loginMessage(acct.address, n2, iat) });
    const ok = await t.login(acct.address, n2, iat, sig);
    expect(await t.login(acct.address, n2, iat, sig)).toBeNull();
    t.logout(ok!.token);
    expect(t.resolve(ok!.token)).toBeNull();
  });
});

describe("requireAccount", () => {
  it("accepts a signature or a bearer token and rejects neither", async () => {
    const db = openDb(":memory:");
    const v = createVerifier(db);
    const t = createTokens(db);
    const app = new Hono<AuthEnv>();
    app.use("/me", requireAccount(v, t));
    app.get("/me", (c) => c.json({ address: c.var.address }));
    expect((await app.request("/me")).status).toBe(401);
    const h = await signRequest(acct, { method: "GET", path: "/me" });
    expect(await (await app.request("/me", { headers: h })).json()).toEqual({ address: acct.address });
    const n = t.nonce();
    const iat = new Date().toISOString();
    const { token } = (await t.login(acct.address, n, iat, await acct.signMessage({ message: t.loginMessage(acct.address, n, iat) })))!;
    expect((await app.request("/me", { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
  });
});
