import type { LogEntry } from "./gateway";
import { fmt } from "./gateway";

/** Terminal styling for `kidou up`. Colour is on only for a TTY without NO_COLOR. */
export type Palette = { on: boolean; red: (s: string) => string; dim: (s: string) => string; bold: (s: string) => string; green: (s: string) => string; yellow: (s: string) => string; blue: (s: string) => string; white: (s: string) => string };

export function palette(on: boolean): Palette {
  const c = (code: string) => (s: string) => (on ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { on, red: c("38;5;203"), dim: c("38;5;244"), bold: c("1"), green: c("38;5;78"), yellow: c("38;5;221"), blue: c("38;5;75"), white: c("38;5;255") };
}

// The pinwheel mark: four bars turning around an empty centre (5x5 cells, 2 columns per cell).
const MARK = ["111.1", "....1", "1...1", "1....", "1.111"];
// KIDOU in a 5-row block face.
const FONT: Record<string, string[]> = {
  K: ["1..1", "1.1.", "11..", "1.1.", "1..1"],
  I: ["111", ".1.", ".1.", ".1.", "111"],
  D: ["111.", "1..1", "1..1", "1..1", "111."],
  O: [".11.", "1..1", "1..1", "1..1", ".11."],
  U: ["1..1", "1..1", "1..1", "1..1", ".11."],
};
const cells = (row: string) => [...row].map((ch) => (ch === "1" ? "██" : "  ")).join("");

export function banner(p: Palette, version: string): string {
  const word = (r: number) => [..."KIDOU"].map((ch) => cells(FONT[ch][r])).join(" ");
  const lines = MARK.map((row, r) => `  ${p.red(cells(row))}    ${p.white(word(r))}`);
  lines.push("", `  ${p.bold("Per-second compute for AI agents")} ${p.dim(`· code · browsers · GPU · paid in USDG · v${version}`)}`);
  return lines.join("\n");
}

export type Status = {
  gateway: string; dashboard: string; upstream: string; address: string; balance: string | null;
  limits: { dailyUsdg: string; perRequestUsdg: string }; spentToday: string; keyHint: string; online: boolean;
};
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function statusBlock(p: Palette, s: Status): string {
  const row = (k: string, v: string) => `  ${p.dim(k.padEnd(11))}${v}`;
  const rule = `  ${p.dim("─".repeat(66))}`;
  return [
    rule,
    row("Gateway", `${p.green("●")} ${p.bold(s.gateway)}  ${p.dim("agents call /v1/* here")}`),
    row("Dashboard", p.blue(s.dashboard)),
    row("Node", `${s.upstream}  ${s.online ? p.green("online") : p.red("unreachable")}`),
    row("Wallet", `${short(s.address)}  ${p.dim("~/.kidou/key, never leaves this machine")}`),
    row("Balance", s.balance === null ? p.dim("unknown") : `${p.bold(`${s.balance} USDG`)}`),
    row("Limits", `${s.limits.dailyUsdg} USDG/day · ${s.limits.perRequestUsdg} per request  ${p.dim(`(${s.spentToday} spent today)`)}`),
    row("Agent key", `${s.keyHint}  ${p.dim("press k to print it")}`),
    rule,
    `  ${p.bold("o")} ${p.dim("open dashboard")}   ${p.bold("k")} ${p.dim("agent key")}   ${p.bold("b")} ${p.dim("balance")}   ${p.bold("c")} ${p.dim("connect an agent")}   ${p.bold("q")} ${p.dim("quit")}`,
    "",
  ].join("\n");
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour12: false });

export function logLine(p: Palette, e: LogEntry, time: (iso: string) => string = clock): string {
  const st = String(e.status);
  const status = e.status < 300 ? p.green(st) : e.status < 500 ? p.yellow(st) : p.red(st);
  const path = e.path.length > 30 ? `${e.path.slice(0, 29)}…` : e.path.padEnd(30);
  const ms = e.ms >= 1000 ? `${(e.ms / 1000).toFixed(1)}s` : `${e.ms}ms`;
  const cost = e.charged ? p.white(`${fmt(e.charged)} USDG`.padEnd(14)) : p.dim("·".padEnd(14));
  const tail = e.error ? p.yellow(e.error) : p.dim(e.source);
  return `  ${p.dim(time(e.ts))}  ${p.bold(e.method.padEnd(6))} ${path} ${status}  ${ms.padStart(6)}  ${cost} ${tail}`;
}
