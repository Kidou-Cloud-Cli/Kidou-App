import { describe, expect, it } from "vitest";
import { chargeFor, fmtUsdg, loadConfig, openDb, tx, usdg } from "../src";

const KEY = "0x" + "11".repeat(32);
const ADDR = "0x1111111111111111111111111111111111111111";

describe("money", () => {
  it("converts USDG strings to integer micro-USDG with at most 6 decimals", () => {
    expect(usdg("0.0003")).toBe(300n);
    expect(usdg("1")).toBe(1_000_000n);
    expect(usdg(20)).toBe(20_000_000n);
    expect(() => usdg("1.0000001")).toThrow();
    expect(() => usdg("-1")).toThrow();
    expect(() => usdg("abc")).toThrow();
  });

  it("formats micro-USDG", () => {
    expect(fmtUsdg(1_234_500n)).toBe("1.2345");
    expect(fmtUsdg(300n)).toBe("0.0003");
    expect(fmtUsdg(0n)).toBe("0");
  });

  it("charges per started second with a 1 second minimum", () => {
    expect(chargeFor(0, 300n)).toBe(300n);
    expect(chargeFor(0.2, 300n)).toBe(300n);
    expect(chargeFor(2, 300n)).toBe(600n);
    expect(chargeFor(2.01, 300n)).toBe(900n);
  });
});

describe("loadConfig", () => {
  it("uses spec defaults", () => {
    const c = loadConfig({});
    expect(c.chainId).toBe(4663);
    expect(c.rates).toEqual({ code: 300n, browser: 1000n });
    expect(c.trialMicro).toBe(10_000n);
    expect(c.limits).toMatchObject({ idleSec: 60, maxSessionSec: 3600, maxConcurrentPerWallet: 3 });
    expect(c.paywallEnabled).toBe(false);
    expect(c.gpuEnabled).toBe(false);
    expect(c.brand).toBe("Kidou");
    expect(c.host).toBe("0.0.0.0");
  });

  it("binds to HOST when set (127.0.0.1 behind a reverse proxy)", () => {
    expect(loadConfig({ HOST: "127.0.0.1" }).host).toBe("127.0.0.1");
  });

  it("binds the browser egress proxy to EGRESS_HOST (the sandbox bridge gateway in production)", () => {
    expect(loadConfig({}).egressHost).toBe("0.0.0.0");
    expect(loadConfig({ EGRESS_HOST: "172.30.0.1" }).egressHost).toBe("172.30.0.1");
  });

  it("derives paywall and gpu switches from secrets", () => {
    expect(loadConfig({ PAY_TO: ADDR, SETTLER_PRIVATE_KEY: KEY }).paywallEnabled).toBe(true);
    expect(loadConfig({ RUNPOD_API_KEY: "rp_x" }).gpuEnabled).toBe(true);
    expect(() => loadConfig({ PAY_TO: "0x12" })).toThrow();
  });
});

describe("db", () => {
  it("rolls back a transaction that throws", () => {
    const db = openDb(":memory:");
    db.exec("CREATE TABLE t (v INTEGER)");
    expect(() => tx(db, () => { db.prepare("INSERT INTO t VALUES (1)").run(); throw new Error("x"); })).toThrow("x");
    expect(db.prepare("SELECT COUNT(*) n FROM t").get()).toEqual({ n: 0 });
    tx(db, () => db.prepare("INSERT INTO t VALUES (2)").run());
    expect(db.prepare("SELECT COUNT(*) n FROM t").get()).toEqual({ n: 1 });
  });
});
