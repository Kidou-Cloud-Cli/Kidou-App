import { describe, expect, it } from "vitest";
import { banner, logLine, palette, statusBlock } from "../src/tui";

const plain = palette(false);
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

describe("terminal UI", () => {
  it("draws the mark and the KIDOU wordmark, with no colour codes when colour is off", () => {
    const b = banner(plain, "0.2.0");
    expect(b).not.toMatch(/\x1b\[/);
    expect(b).toContain("██");
    expect(b).toContain("v0.2.0");
    expect(b.split("\n").length).toBeGreaterThanOrEqual(5);
  });

  it("colours the banner when colour is on", () => {
    expect(banner(palette(true), "0.2.0")).toMatch(/\x1b\[/);
  });

  it("lists gateway, dashboard, node, wallet, balance and limits", () => {
    const s = strip(statusBlock(palette(true), {
      gateway: "http://localhost:4663", dashboard: "http://localhost:4663/local/#t=abc", upstream: "https://kidou.cloud",
      address: "0x0fBB3E07651C9ceE19e298d93241040C204d5580", balance: "0.0097", limits: { dailyUsdg: "1", perRequestUsdg: "0.25" }, spentToday: "0.0003", keyHint: "kd_abc…wxyz", online: true,
    }));
    for (const want of ["http://localhost:4663", "/local/#t=abc", "https://kidou.cloud", "0x0fBB…5580", "0.0097 USDG", "1 USDG/day", "0.25 per request", "0.0003 spent today", "kd_abc…wxyz"]) expect(s).toContain(want);
  });

  it("formats a request log line with time, method, path, status, duration and charge", () => {
    const l = strip(logLine(palette(true), { id: 1, ts: "2026-12-01T10:02:03.000Z", method: "POST", path: "/v1/run", status: 200, ms: 1234, source: "agent", charged: "300" }, (iso) => iso.slice(11, 19)));
    expect(l).toMatch(/10:02:03\s+POST\s+\/v1\/run\s+200\s+1\.2s\s+0\.0003 USDG\s+agent/);
  });

  it("shows why a request was refused", () => {
    const l = strip(logLine(plain, { id: 2, ts: "2026-12-01T10:02:03.000Z", method: "POST", path: "/v1/sessions", status: 403, ms: 0, source: "agent", error: "local_limit:daily" }, (iso) => iso.slice(11, 19)));
    expect(l).toContain("403");
    expect(l).toContain("local_limit:daily");
  });
});
