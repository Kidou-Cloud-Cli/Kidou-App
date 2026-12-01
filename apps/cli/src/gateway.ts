import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import type { LocalAccount } from "viem";
import { signRequest } from "@kidou/auth";

/**
 * The local gateway behind `kidou` / `kidou up`: agents on this machine call http://localhost:4663/v1/...
 * with a local agent key; the gateway applies local spend limits, signs with the local wallet and forwards
 * to the node. It also serves the local dashboard (/local/) and its control API (/api/*).
 * Uses web Request/Response so it can be tested without a socket.
 */

export type Limits = { dailyUsdg: string; perRequestUsdg: string };
export type GatewayState = { key: string; limits: Limits; spent: { day: string; micro: string } };
export type LogEntry = { id: number; ts: string; method: string; path: string; status: number; ms: number; source: "agent" | "dashboard" | "public"; charged?: string; error?: string };
export interface Store { read(): GatewayState | null; write(s: GatewayState): void }

export const DEFAULT_LIMITS: Limits = { dailyUsdg: "1", perRequestUsdg: "0.25" };
export const newKey = () => `kd_${randomBytes(24).toString("base64url")}`;

export function memoryStore(initial?: GatewayState): Store & { read(): GatewayState | null } {
  let s = initial ? structuredClone(initial) : null;
  return { read: () => (s ? structuredClone(s) : null), write: (n) => { s = structuredClone(n); } };
}

/** ~/.kidou/gateway.json, mode 600 (it holds the agent key). */
export function fileStore(path: string): Store {
  return {
    read: () => { try { return JSON.parse(readFileSync(path, "utf8")) as GatewayState; } catch { return null; } },
    write: (s) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
      try { chmodSync(path, 0o600); } catch { /* windows */ }
    },
  };
}

const USDG = /^(\d{1,9})(?:\.(\d{1,6}))?$/;
export const toMicro = (v: unknown): bigint | null => {
  const m = typeof v === "string" || typeof v === "number" ? USDG.exec(String(v).trim()) : null;
  return m ? BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0")) : null;
};
export const fmt = (micro: bigint | string) => {
  const m = BigInt(micro);
  const f = (m % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${m / 1_000_000n}${f ? `.${f}` : ""}`;
};

const same = (a: string | null | undefined, b: string) => {
  if (!a) return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const PUBLIC = [/^\/v1\/(pricing|node|health|stats|metrics)$/, /^\/v1\/gpu\/models$/, /^\/v1\/receipts\/[^/]+$/];
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain; charset=utf-8", ".webp": "image/webp", ".jpg": "image/jpeg",
};
const HOP = new Set(["authorization", "x-kidou-local", "host", "origin", "referer", "cookie", "connection", "content-length", "accept-encoding", "x-kidou-address", "x-kidou-ts", "x-kidou-nonce", "x-kidou-sig"]);

export type GatewayOptions = {
  account: Pick<LocalAccount, "address" | "signMessage">;
  upstream: string;
  store: Store;
  port: number;
  /** Per-process secret the dashboard sends as x-kidou-local (it arrives in the URL fragment the CLI opens). */
  uiToken: string;
  uiDir?: string;
  fetchFn?: typeof fetch;
  now?: () => number;
  version: string;
  /** Top-up over x402 from the local wallet (the SDK's topUp); dashboard only. */
  topUp?: (amountUsdg: string) => Promise<unknown>;
};

export function createGateway(o: GatewayOptions) {
  const f = (u: string, i?: RequestInit) => Promise.resolve((o.fetchFn ?? fetch)(u, i));
  const now = o.now ?? Date.now;
  const upstream = o.upstream.replace(/\/+$/, "");
  const hosts = new Set([`localhost:${o.port}`, `127.0.0.1:${o.port}`, `[::1]:${o.port}`]);
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  const uiDir = o.uiDir ? resolve(o.uiDir) : undefined;

  let state: GatewayState = o.store.read() ?? { key: newKey(), limits: { ...DEFAULT_LIMITS }, spent: { day: "", micro: "0" } };
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const roll = () => { if (state.spent.day !== today()) state = { ...state, spent: { day: today(), micro: "0" } }; };
  const save = () => o.store.write(state);
  roll(); save();

  const logs: LogEntry[] = [];
  const subs = new Set<(e: LogEntry) => void>();
  let seq = 0;
  const log = (e: Omit<LogEntry, "id" | "ts">) => {
    const entry = { id: ++seq, ts: new Date(now()).toISOString(), ...e };
    logs.unshift(entry);
    if (logs.length > 200) logs.pop();
    for (const s of subs) { try { s(entry); } catch { /* a closed listener */ } }
    return entry;
  };

  let rates: { at: number; v: Record<string, string> } | null = null;
  const getRates = async () => {
    if (rates && now() - rates.at < 60_000) return rates.v;
    const r = await f(`${upstream}/v1/pricing`).then((x) => x.json() as Promise<{ rates?: Record<string, string> }>).catch(() => null);
    if (r?.rates) rates = { at: now(), v: r.rates };
    return r?.rates ?? {};
  };

  const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...extra } });

  /** Worst-case micro-USDG a call can cost, from the fields the node itself caps it with. */
  async function worstCase(method: string, path: string, body: any): Promise<bigint> {
    if (method !== "POST" || !body || typeof body !== "object") return 0n;
    if (path === "/v1/sessions") return toMicro(body.budget) ?? 0n;
    if (/^\/v1\/gpu\/[^/]+\/run$/.test(path)) return toMicro(body.maxCost) ?? 0n;
    if (path === "/v1/run") {
      const rate = toMicro((await getRates())[body.kind === "browser" ? "browser" : "code"]);
      const secs = Number(body.maxSeconds);
      return rate !== null && Number.isFinite(secs) && secs > 0 ? rate * BigInt(Math.ceil(secs)) : 0n;
    }
    return 0n;
  }

  async function proxy(req: Request, url: URL, source: LogEntry["source"]): Promise<Response> {
    const t0 = now();
    const method = req.method.toUpperCase();
    const path = url.pathname;
    const text = method === "GET" || method === "HEAD" ? "" : await req.text();
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* the node answers bad JSON itself */ }

    if (path === "/v1/credits") {
      log({ method, path, status: 403, ms: 0, source, error: "topup_from_dashboard" });
      return json({ error: "topup_from_dashboard", detail: "Top-ups are paid on chain from your wallet. Use the Top up panel in the local dashboard or `kidou topup <amount>`." }, 403);
    }
    if (source !== "public") {
      roll();
      const worst = await worstCase(method, path, parsed);
      const per = toMicro(state.limits.perRequestUsdg) ?? 0n, daily = toMicro(state.limits.dailyUsdg) ?? 0n, spent = BigInt(state.spent.micro);
      const over = worst > per ? "per_request" : spent + worst > daily ? "daily" : null;
      if (over) {
        log({ method, path, status: 403, ms: now() - t0, source, error: `local_limit:${over}` });
        return json({ error: "local_limit", limit: over, worstCase: fmt(worst), perRequestUsdg: state.limits.perRequestUsdg, dailyUsdg: state.limits.dailyUsdg, spentToday: fmt(spent), detail: "Raise the limit in the local dashboard (Limits) or lower budget / maxCost / maxSeconds." }, 403);
      }
    }

    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => { if (!HOP.has(k.toLowerCase())) headers[k] = v; });
    if (source !== "public") Object.assign(headers, await signRequest(o.account, { method, path, body: text }));
    let res: Response;
    try {
      res = await f(`${upstream}${path}${url.search}`, { method, headers, body: text || undefined });
    } catch (e) {
      log({ method, path, status: 502, ms: now() - t0, source, error: "upstream_unreachable" });
      return json({ error: "upstream_unreachable", upstream, detail: (e as Error).message }, 502);
    }

    let charged: string | undefined;
    if ((res.headers.get("content-type") ?? "").includes("application/json")) {
      const j = await res.clone().json().catch(() => null) as { receipt?: { charged?: unknown } } | null;
      const c = j?.receipt?.charged;
      if (typeof c === "string" && /^\d+$/.test(c)) {
        charged = c;
        roll();
        state = { ...state, spent: { day: state.spent.day, micro: String(BigInt(state.spent.micro) + BigInt(c)) } };
        save();
      }
    }
    // The dashboard's own reads (balance, sessions, rates) and public reads are polling, not activity.
    if (source === "agent" || method !== "GET" || charged) log({ method, path, status: res.status, ms: now() - t0, source, ...(charged ? { charged } : {}) });
    const out = new Headers();
    res.headers.forEach((v, k) => { if (!["content-encoding", "content-length", "transfer-encoding", "connection"].includes(k)) out.set(k, v); });
    return new Response(res.body, { status: res.status, headers: out });
  }

  function events(): Response {
    let send: ((e: LogEntry) => void) | undefined;
    let beat: ReturnType<typeof setInterval> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        const enc = new TextEncoder();
        send = (e) => c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
        subs.add(send);
        c.enqueue(enc.encode(": connected\n\n"));
        beat = setInterval(() => { try { c.enqueue(enc.encode(": ping\n\n")); } catch { /* closed */ } }, 25_000);
        (beat as { unref?: () => void }).unref?.();
      },
      cancel() { if (send) subs.delete(send); if (beat) clearInterval(beat); },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" } });
  }

  async function api(req: Request, url: URL): Promise<Response> {
    const p = url.pathname, m = req.method.toUpperCase();
    if (p === "/api/status" && m === "GET") {
      roll();
      return json({
        version: o.version, upstream, address: o.account.address, gateway: { url: `http://localhost:${o.port}`, port: o.port },
        limits: state.limits, spentToday: fmt(state.spent.micro), day: state.spent.day, keyHint: `${state.key.slice(0, 6)}…${state.key.slice(-4)}`,
      });
    }
    if (p === "/api/logs" && m === "GET") return json(logs);
    if (p === "/api/events" && m === "GET") return events();
    if (p === "/api/key" && m === "GET") return json({ key: state.key });
    if (p === "/api/key/rotate" && m === "POST") { state = { ...state, key: newKey() }; save(); return json({ key: state.key }); }
    if (p === "/api/limits" && m === "PUT") {
      const b = await req.json().catch(() => null) as Partial<Limits> | null;
      const d = toMicro(b?.dailyUsdg), r = toMicro(b?.perRequestUsdg);
      if (d === null || r === null) return json({ error: "invalid_limits", detail: "dailyUsdg and perRequestUsdg must be USDG amounts like \"1\" or \"0.25\"." }, 400);
      state = { ...state, limits: { dailyUsdg: fmt(d), perRequestUsdg: fmt(r) } };
      save();
      return json({ limits: state.limits });
    }
    if (p === "/api/topup" && m === "POST") {
      if (!o.topUp) return json({ error: "topup_unavailable" }, 501);
      const b = await req.json().catch(() => null) as { amount?: unknown } | null;
      const amount = toMicro(b?.amount);
      if (amount === null || amount <= 0n) return json({ error: "invalid_amount" }, 400);
      try { return json(await o.topUp(fmt(amount))); } catch (e) {
        const err = e as { status?: number; code?: string; body?: unknown; message?: string };
        return json({ error: err.code ?? "topup_failed", detail: err.message, body: err.body }, err.status && err.status >= 400 ? err.status : 502);
      }
    }
    return json({ error: "not_found" }, 404);
  }

  function file(url: URL): Response {
    let rel: string;
    try { rel = decodeURIComponent(url.pathname); } catch { return new Response("Not found", { status: 404 }); }
    if (rel === "/") return new Response(null, { status: 302, headers: { location: "/local/" } });
    if (!uiDir) return new Response(`<!doctype html><meta charset=utf-8><title>Kidou</title><p>Kidou gateway is running. Agents: POST http://localhost:${o.port}/v1/run with your agent key.`, { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
    const target = normalize(join(uiDir, rel.endsWith("/") ? `${rel}index.html` : rel));
    if (target !== uiDir && !target.startsWith(uiDir + sep)) return new Response("Not found", { status: 404 });
    let path = target;
    if (!existsSync(path) || statSync(path).isDirectory()) {
      const alt = [join(target, "index.html"), `${target}.html`].find((x) => existsSync(x));
      if (!alt) {
        const nf = join(uiDir, "404.html");
        return new Response(existsSync(nf) ? readFileSync(nf) : "Not found", { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
      }
      path = alt;
    }
    const immutable = rel.startsWith("/_next/static/");
    return new Response(readFileSync(path), { headers: { "content-type": TYPES[extname(path).toLowerCase()] ?? "application/octet-stream", "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" } });
  }

  async function handle(req: Request, meta: { host?: string } = {}): Promise<Response> {
    const host = (meta.host ?? req.headers.get("host") ?? "").toLowerCase();
    if (!hosts.has(host)) return json({ error: "bad_host", detail: `Open the gateway as http://localhost:${o.port}` }, 403);
    const origin = req.headers.get("origin");
    if (origin && !origins.has(origin)) return json({ error: "bad_origin" }, 403);
    const url = new URL(req.url);
    const local = req.headers.get("x-kidou-local") ?? (url.pathname === "/api/events" ? url.searchParams.get("t") : null);
    const fromUi = same(local, o.uiToken);

    if (url.pathname.startsWith("/api/")) return fromUi ? api(req, url) : json({ error: "dashboard_token_required", detail: "Open the dashboard link printed by `kidou` (or press o in its terminal)." }, 401);
    if (url.pathname.startsWith("/v1/")) {
      const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim();
      const source = fromUi ? "dashboard" : same(bearer, state.key) ? "agent" : null;
      if (source) return proxy(req, url, source);
      if (req.method.toUpperCase() === "GET" && PUBLIC.some((r) => r.test(url.pathname))) return proxy(req, url, "public");
      return json({ error: "gateway_key_required", detail: `Send your local agent key: Authorization: Bearer <key>. Find it in the dashboard (http://localhost:${o.port}/local/) or with \`kidou key\`.` }, 401);
    }
    return file(url);
  }

  return {
    handle,
    logs: () => logs.slice(),
    state: () => structuredClone(state),
    subscribe: (fn: (e: LogEntry) => void) => { subs.add(fn); return () => subs.delete(fn); },
  };
}
