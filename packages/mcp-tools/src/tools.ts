import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { KidouError, type BrowserAction, type Kidou } from "@kidou/sdk";

type Insufficient = { insufficient: true };
export type Backend = {
  runCode(runtime: "python" | "node" | "shell", code: string, maxSeconds: number): Promise<{ stdout: string; stderr: string; exitCode: number | null; receiptId: string; charged: string } | Insufficient>;
  browse(url: string, actions: Record<string, unknown>[], screenshot: boolean): Promise<{ results: any[]; receiptId: string; charged: string } | Insufficient>;
  gpuRun(model: string, input: unknown, maxCost: string): Promise<{ output: unknown; receiptId: string; charged: string } | Insufficient>;
  balance(): Promise<{ available: string; held: string }>;
  pricing(): Promise<unknown>;
};

const micro = (m: string) => { const v = BigInt(m); const f = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, ""); return `${v / 1_000_000n}${f ? `.${f}` : ""}`; };
const RUNTIME = z.enum(["python", "node", "shell"]);

/** Python/Node source goes in as base64 on stdin: multi-line code survives and the shell expands nothing. */
export function buildCodeCommand(runtime: "python" | "node" | "shell", code: string): string {
  if (runtime === "shell") return code;
  const b64 = Buffer.from(code, "utf8").toString("base64");
  return `printf '%s' '${b64}' | base64 -d | ${runtime === "python" ? "python3 -" : "node"}`;
}

export function createKidouMcpServer(backend: Backend, o: { name: string; topUpUrl: string; version?: string }) {
  const server = new McpServer({ name: o.name, version: o.version ?? "0.1.0" });
  const short = { content: [{ type: "text" as const, text: `Balance too low. Top up USDG at ${o.topUpUrl} or with \`kidou topup 1\`, then try again.` }] };
  const txt = (s: string) => ({ content: [{ type: "text" as const, text: s }] });

  server.registerTool("run_code", {
    description: "Run code in an isolated sandbox (no network), billed per second in USDG on Robinhood Chain. Returns stdout, stderr, exit code and a signed receipt id.",
    inputSchema: { runtime: RUNTIME, code: z.string().min(1).max(100_000).describe("For python/node: the program source. For shell: a shell command."), maxSeconds: z.number().int().min(1).max(600).optional() },
  }, async ({ runtime, code, maxSeconds }) => {
    const r = await backend.runCode(runtime, code, maxSeconds ?? 60);
    if ("insufficient" in r) return short;
    return txt(`exit ${r.exitCode}\n--- stdout ---\n${r.stdout}${r.stderr ? `\n--- stderr ---\n${r.stderr}` : ""}\n--- receipt ${r.receiptId.slice(0, 10)}… charged ${micro(r.charged)} USDG`);
  });

  server.registerTool("browse", {
    description: "Open a real Chromium browser (filtered internet access), go to a URL and run actions: click, type, wait, text, screenshot, evaluate. Billed per second.",
    inputSchema: { url: z.string().url(), actions: z.array(z.record(z.unknown())).max(49).optional().describe('e.g. [{"type":"click","selector":"#login"},{"type":"text","selector":"h1"}]'), screenshot: z.boolean().optional() },
  }, async ({ url, actions, screenshot }) => {
    const r = await backend.browse(url, actions ?? [{ type: "text" }], screenshot ?? false);
    if ("insufficient" in r) return short;
    const content: any[] = [];
    for (const x of r.results) {
      if (x.ok && x.value?.png) content.push({ type: "image", data: x.value.png, mimeType: "image/png" });
      else content.push({ type: "text", text: x.ok ? (typeof x.value === "string" ? x.value : JSON.stringify(x.value ?? "ok")) : `error: ${x.error}` });
    }
    content.push({ type: "text", text: `receipt ${r.receiptId.slice(0, 10)}… charged ${micro(r.charged)} USDG` });
    return { content };
  });

  server.registerTool("gpu_run", {
    description: "Run an open model on a rented GPU (see pricing for models). Billed by GPU execution time only; never more than maxCost.",
    inputSchema: { model: z.string(), input: z.record(z.unknown()).describe("Model input, e.g. {\"prompt\": \"...\"}"), maxCost: z.string().regex(/^\d+(\.\d{1,6})?$/).describe("USDG cap, e.g. 0.05") },
  }, async ({ model, input, maxCost }) => {
    const r = await backend.gpuRun(model, input, maxCost);
    if ("insufficient" in r) return short;
    return txt(`${typeof r.output === "string" ? r.output : JSON.stringify(r.output, null, 2)}\n--- receipt ${r.receiptId.slice(0, 10)}… charged ${micro(r.charged)} USDG`);
  });

  server.registerTool("balance", { description: "Your Kidou USDG balance (available and held).", inputSchema: {} }, async () => {
    const b = await backend.balance();
    return txt(`available ${micro(b.available)} USDG, held ${micro(b.held)} USDG`);
  });

  server.registerTool("pricing", { description: "Per-second prices, billing rules and GPU models.", inputSchema: {} }, async () => txt(JSON.stringify(await backend.pricing(), null, 2)));

  return server;
}

/** Backend over the SDK (stdio MCP and tests): claims the trial on an empty balance, opens a session, runs, always stops. */
export function sdkBackend(sdk: Kidou): Backend {
  const funds = async () => { const b = await sdk.balance(); if (BigInt(b.available) === 0n) await sdk.trial(); };
  const guard = async <T>(fn: () => Promise<T>): Promise<T | Insufficient> => {
    try { return await fn(); } catch (e) { if (e instanceof KidouError && e.code === "insufficient_balance") return { insufficient: true }; throw e; }
  };
  /** Budget = min(seconds x rate, available balance); insufficient when it cannot cover one second. */
  const budgetFor = async (kind: "code" | "browser", seconds: number) => {
    const rate = (await sdk.pricing()).rates[kind] as string;
    const [w, f = ""] = rate.split(".");
    const microRate = BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, "0"));
    const available = BigInt((await sdk.balance()).available);
    const want = microRate * BigInt(seconds);
    const budget = want < available ? want : available;
    if (budget < microRate) throw new KidouError(402, "insufficient_balance");
    return micro(String(budget));
  };
  return {
    runCode: (runtime, code, maxSeconds) => guard(async () => {
      await funds();
      const s = await sdk.open({ kind: "code", runtime, budget: await budgetFor("code", maxSeconds) });
      let stdout = "", stderr = "", exit: { code: number | null } = { code: null };
      let done: Awaited<ReturnType<Kidou["stop"]>>;
      try {
        const cmd = buildCodeCommand(runtime, code);
        exit = await sdk.exec(s.id, cmd, (w, t) => { if (w === "stdout") stdout += t; else stderr += t; }, maxSeconds);
      } finally {
        done = await sdk.stop(s.id);
      }
      return { stdout, stderr, exitCode: exit.code, receiptId: done.receipt.id, charged: done.charged };
    }),
    browse: (url, actions, screenshot) => guard(async () => {
      await funds();
      const s = await sdk.open({ kind: "browser", budget: await budgetFor("browser", 60) });
      let results: any[] = [];
      let done: Awaited<ReturnType<Kidou["stop"]>>;
      try {
        results = (await sdk.browse(s.id, [{ type: "goto", url }, ...(actions as BrowserAction[]), ...(screenshot ? [{ type: "screenshot" }] : [])])).results;
      } finally {
        done = await sdk.stop(s.id);
      }
      return { results, receiptId: done.receipt.id, charged: done.charged };
    }),
    gpuRun: (model, input, maxCost) => guard(async () => {
      await funds();
      const r = await sdk.gpuRun(model, input, maxCost);
      return { output: r.output, receiptId: r.receipt.id, charged: r.receipt.charged };
    }),
    balance: () => sdk.balance(),
    pricing: async () => ({ ...(await sdk.pricing()), gpuModels: await sdk.gpuModels() }),
  };
}
