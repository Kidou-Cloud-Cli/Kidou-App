import type { LocalAccount } from "viem";
import { signRequest } from "@kidou/auth";
import { verifyReceipt, type SignedReceipt } from "@kidou/receipts";
import { decodeHeader, encodeHeader, signPayment, type PaymentRequirements } from "@kidou/x402";

export class KidouError extends Error {
  name = "KidouError";
  constructor(readonly status: number, readonly code: string, readonly body?: unknown) { super(`${status} ${code}`); }
}

type Account = Pick<LocalAccount, "address" | "signMessage" | "signTypedData">;
export type Session = { id: string; kind: "code" | "browser"; runtime: string | null; status: string; reason: string | null; seconds: number; held: string; charged: string; costSoFar: string; receipt: any };
export type BrowserAction = Record<string, unknown> & { type: string };

const BIG = ["seconds", "rate", "charged", "held", "startedAt", "endedAt"];
export const toMicro = (usdg: string): bigint => { const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(usdg.trim()); if (!m) throw new Error(`invalid USDG amount: ${usdg}`); return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0"); };
export const reviveReceipt = (r: any): SignedReceipt => { const x = { ...r }; for (const k of BIG) x[k] = BigInt(x[k]); return x; };

export class Kidou {
  readonly baseUrl: string;
  private readonly account?: Account;
  private readonly f: typeof fetch;
  private nodeAddress?: string;
  /** Called when a payment fails for lack of a Permit2 approval. Must send approve(Permit2, max) from the user's own wallet (the user pays that gas). */
  approvePermit2?: () => Promise<void>;

  constructor(o: { baseUrl: string; account?: Account; fetch?: typeof fetch; approvePermit2?: () => Promise<void> }) {
    this.baseUrl = o.baseUrl.replace(/\/$/, "");
    this.account = o.account;
    this.f = o.fetch ?? fetch;
    this.approvePermit2 = o.approvePermit2;
  }

  get address() { return this.account?.address; }

  private async raw(method: string, path: string, body?: unknown, signed = true, extra: Record<string, string> = {}): Promise<Response> {
    const text = body === undefined ? "" : JSON.stringify(body);
    const headers: Record<string, string> = { ...extra, ...(text ? { "content-type": "application/json" } : {}) };
    if (signed) {
      if (!this.account) throw new Error("this call needs an account (private key)");
      Object.assign(headers, await signRequest(this.account, { method, path: path.split("?")[0], body: text }));
    }
    return this.f(this.baseUrl + path, { method, headers, body: text || undefined });
  }

  private async json<T>(method: string, path: string, body?: unknown, signed = true): Promise<T> {
    const res = await this.raw(method, path, body, signed);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new KidouError(res.status, (j as any).error ?? `http_${res.status}`, j);
    return j as T;
  }

  pricing() { return this.json<any>("GET", "/v1/pricing", undefined, false); }
  node() { return this.json<any>("GET", "/v1/node", undefined, false); }
  async balance() { return (await this.json<{ balance: { available: string; held: string } }>("GET", "/v1/me")).balance; }
  me() { return this.json<any>("GET", "/v1/me"); }
  trial() { return this.json<{ granted: boolean; amount: string; balance: { available: string; held: string } }>("POST", "/v1/trial"); }

  open(o: { kind: "code"; runtime: "python" | "node" | "shell"; budget: string } | { kind: "browser"; budget: string }) { return this.json<Session>("POST", "/v1/sessions", o); }
  get(id: string) { return this.json<Session>("GET", `/v1/sessions/${id}`); }
  sessions() { return this.json<Session[]>("GET", "/v1/sessions"); }
  stop(id: string) { return this.json<Session>("POST", `/v1/sessions/${id}/stop`); }
  browse(id: string, actions: BrowserAction[]) { return this.json<{ results: any[] }>("POST", `/v1/sessions/${id}/exec`, { actions }); }

  /** Runs a command in a code session, streaming decoded output to onChunk. */
  async exec(id: string, cmd: string, onChunk?: (stream: "stdout" | "stderr", text: string) => void, timeoutSec?: number): Promise<{ code: number | null; signal: string | null }> {
    const res = await this.raw("POST", `/v1/sessions/${id}/exec`, { cmd, timeoutSec });
    if (!res.ok) { const j = await res.json().catch(() => ({})); throw new KidouError(res.status, (j as any).error ?? "exec_failed", j); }
    let exit = { code: null as number | null, signal: null as string | null };
    let buf = "";
    const handle = (line: string) => {
      if (!line.trim()) return;
      const m = JSON.parse(line);
      if (m.t === "o" || m.t === "e") onChunk?.(m.t === "o" ? "stdout" : "stderr", Buffer.from(m.d, "base64").toString());
      else if (m.t === "x") exit = { code: m.code, signal: m.signal };
      else if (m.t === "err") throw new KidouError(409, m.error);
    };
    const reader = res.body?.getReader();
    if (!reader) { for (const l of (await res.text()).split("\n")) handle(l); return exit; }
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
    }
    handle(buf);
    return exit;
  }

  gpuModels() { return this.json<any[]>("GET", "/v1/gpu/models", undefined, false); }
  gpuRun(model: string, input: unknown, maxCost: string) { return this.json<{ output: unknown; receipt: any }>("POST", `/v1/gpu/${encodeURIComponent(model)}/run`, { input, maxCost }); }

  /** Refuses to sign anything other than what the caller asked for: amount, USDG, Robinhood Chain, this node's payTo. */
  private async checkRequirement(req: PaymentRequirements, expected: bigint) {
    const node = await this.node();
    const ok = req.network === "eip155:4663"
      && req.asset.toLowerCase() === "0x5fc5360d0400a0fd4f2af552add042d716f1d168"
      && BigInt(req.amount) === expected
      && typeof node.payTo === "string" && req.payTo.toLowerCase() === node.payTo.toLowerCase();
    if (!ok) throw new KidouError(400, "payment_request_mismatch", { requested: req, expectedAmount: expected.toString() });
  }

  /** Pays an x402 endpoint: 402 -> sign the Permit2 payment -> retry. On a missing approval, approves from the user's wallet and retries. */
  private async payX402(path: string, body: unknown, expected: bigint): Promise<any> {
    if (!this.account) throw new Error("payments need an account (private key)");
    const text = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = text ? { "content-type": "application/json" } : {};
    const first = await this.f(this.baseUrl + path, { method: "POST", headers, body: text });
    if (first.status !== 402) { const j = await first.json().catch(() => ({})); if (!first.ok) throw new KidouError(first.status, (j as any).error ?? "error", j); return j; }
    const attempt = async () => {
      const req = (decodeHeader(first.headers.get("payment-required") ?? "") as { accepts: PaymentRequirements[] }).accepts[0];
      await this.checkRequirement(req, expected);
      const payload = await signPayment(this.account!, req);
      return this.f(this.baseUrl + path, { method: "POST", headers: { ...headers, "payment-signature": encodeHeader(payload) }, body: text });
    };
    let res = await attempt();
    let j: any = await res.json().catch(() => ({}));
    if (res.status === 402 && j.error === "insufficient_allowance" && this.approvePermit2) {
      await this.approvePermit2();
      res = await attempt();
      j = await res.json().catch(() => ({}));
    }
    if (!res.ok) throw new KidouError(res.status, j.error ?? "payment_failed", j);
    return j;
  }

  topUp(amountUsdg: string) { return this.payX402(`/v1/credits?amount=${encodeURIComponent(amountUsdg)}`, undefined, toMicro(amountUsdg)); }
  async run(job: { kind: "code"; runtime: "python" | "node" | "shell"; cmd: string; maxSeconds: number } | { kind: "browser"; actions: BrowserAction[]; maxSeconds: number }) {
    const rate = toMicro((await this.pricing()).rates[job.kind]);
    return this.payX402("/v1/run", job, rate * BigInt(job.maxSeconds));
  }

  async login(): Promise<{ token: string; expiresAt: string }> {
    if (!this.account) throw new Error("login needs an account");
    const n = await this.json<{ nonce: string; issuedAt: string; message: string }>("POST", "/v1/auth/nonce", { address: this.account.address }, false);
    const signature = await this.account.signMessage({ message: n.message });
    return this.json("POST", "/v1/auth/login", { address: this.account.address, nonce: n.nonce, issuedAt: n.issuedAt, signature }, false);
  }

  /** Checks a receipt's signature against this node's published address. */
  async verifyReceipt(r: any): Promise<boolean> {
    this.nodeAddress ??= (await this.node()).node;
    return verifyReceipt(typeof r?.seconds === "bigint" ? r : reviveReceipt(r), this.nodeAddress!);
  }
}
