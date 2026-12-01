import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Kidou } from "@kidou/sdk";
import type { LocalAccount } from "viem";
import { createGateway, fileStore } from "./gateway";
import { banner, logLine, palette, statusBlock } from "./tui";

type UpOptions = { account: LocalAccount; upstream: string; port: number; open: boolean; home: string; version: string };

/** The bundled dashboard (published package: ./ui next to kidou.js; repo: apps/web/out). */
function findUi(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  return [join(here, "ui"), join(here, "..", "..", "web", "out")].find((d) => existsSync(join(d, "local", "index.html")));
}

export function openBrowser(url: string) {
  const [cmd, args] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
    : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try { spawn(cmd, args as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch { /* no browser */ }
}

function toRequest(req: IncomingMessage, port: number): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && k !== "host") headers.set(k, Array.isArray(v) ? v.join(", ") : v);
  const method = req.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? undefined : (Readable.toWeb(req) as ReadableStream<Uint8Array>);
  return new Request(`http://localhost:${port}${req.url ?? "/"}`, { method, headers, body, ...(body ? { duplex: "half" } : {}) } as RequestInit);
}

async function send(res: ServerResponse, r: Response) {
  const headers: Record<string, string> = {};
  r.headers.forEach((v, k) => { headers[k] = v; });
  res.writeHead(r.status, headers);
  if (!r.body) return void res.end();
  const src = Readable.fromWeb(r.body as never);
  res.on("close", () => src.destroy());
  src.on("error", () => res.destroy());
  src.pipe(res);
}

export async function up(o: UpOptions): Promise<number> {
  const p = palette(Boolean(process.stdout.isTTY) && !process.env.NO_COLOR);
  const out = (s: string) => process.stdout.write(s + "\n");
  const client = new Kidou({ baseUrl: o.upstream, account: o.account });
  const uiToken = randomBytes(18).toString("base64url");
  const store = fileStore(join(o.home, "gateway.json"));
  const gw = createGateway({ account: o.account, upstream: o.upstream, store, port: o.port, uiToken, uiDir: findUi(), version: o.version, topUp: (a) => client.topUp(a) });

  const handler = (req: IncomingMessage, res: ServerResponse) => {
    gw.handle(toRequest(req, o.port), { host: req.headers.host })
      .then((r) => send(res, r))
      .catch((e) => { if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "gateway_error", detail: (e as Error).message })); });
  };
  const listen = (host: string) => new Promise<Server>((ok, fail) => { const s = createServer(handler); s.once("error", fail); s.listen(o.port, host, () => ok(s)); });

  const servers: Server[] = [];
  try { servers.push(await listen("127.0.0.1")); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    process.stderr.write(code === "EADDRINUSE"
      ? `${p.red("✗")} Port ${o.port} is busy. Is kidou already running? Open http://localhost:${o.port}/local/ or start on another port: ${p.bold(`kidou up --port ${o.port + 1}`)}\n`
      : `${p.red("✗")} Could not start the gateway: ${(e as Error).message}\n`);
    return 1;
  }
  try { servers.push(await listen("::1")); } catch { /* no IPv6 loopback; 127.0.0.1 is enough */ }

  const gateway = `http://localhost:${o.port}`;
  const dashboard = `${gateway}/local/#t=${uiToken}`;
  const [node, bal] = await Promise.all([
    Promise.race([client.node().catch(() => null), new Promise((r) => setTimeout(() => r(null), 4000))]),
    Promise.race([client.balance().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 4000))]),
  ]);
  const st = gw.state();
  out("");
  out(banner(p, o.version));
  out("");
  out(statusBlock(p, {
    gateway, dashboard, upstream: o.upstream, address: o.account.address, balance: bal ? fmtBal(bal.available) : null,
    limits: st.limits, spentToday: fmtBal(st.spent.micro), keyHint: `${st.key.slice(0, 6)}…${st.key.slice(-4)}`, online: Boolean(node),
  }));
  out(`  ${p.dim("time      method path                           status    took  charged        from")}`);
  gw.subscribe((e) => { if (e.path !== "/v1/health") out(logLine(p, e)); });
  if (o.open) openBrowser(dashboard);

  const stop = () => { out(`\n  ${p.dim("Gateway stopped. Your key and limits are kept in")} ${join(o.home, "gateway.json")}`); for (const s of servers) s.close(); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", async (b) => {
      const k = b.toString();
      if (k === "q" || k === "\u0003") stop();
      else if (k === "o") { openBrowser(dashboard); out(`  ${p.dim("opening")} ${dashboard}`); }
      else if (k === "k") out(`  ${p.dim("agent key")} ${p.bold(gw.state().key)}  ${p.dim("send it as Authorization: Bearer <key>")}`);
      else if (k === "b") { const b2 = await client.balance().catch(() => null); out(`  ${p.dim("balance")} ${b2 ? p.bold(`${fmtBal(b2.available)} USDG`) + p.dim(` · held ${fmtBal(b2.held)}`) : p.red("unreachable")}`); }
      else if (k === "c") {
        const key = gw.state().key;
        out([
          "", `  ${p.bold("Connect an agent")}`,
          `  ${p.dim("curl")}   curl ${gateway}/v1/run -H "Authorization: Bearer ${key}" -H "content-type: application/json" \\`,
          `           -d '{"kind":"code","runtime":"python","cmd":"python3 -c \\"print(6*7)\\"","maxSeconds":10}'`,
          `  ${p.dim("MCP")}    claude mcp add kidou -- npx -y kidou-mcp`,
          `  ${p.dim("env")}    KIDOU_GATEWAY=${gateway}  KIDOU_GATEWAY_KEY=${key}`, "",
        ].join("\n"));
      }
    });
  }
  return new Promise<number>(() => {}); // runs until q / Ctrl-C
}

const fmtBal = (micro: string) => { const m = BigInt(micro); const f = (m % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, ""); return `${m / 1_000_000n}${f ? `.${f}` : ""}`; };
