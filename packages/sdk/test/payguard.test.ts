import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { Kidou } from "../src";

const acct = privateKeyToAccount(("0x" + "77".repeat(32)) as `0x${string}`);
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const PAY_TO = "0x00000000000000000000000000000000000000aa";

function node(req: Record<string, unknown>) {
  const accepts = [{ scheme: "exact", network: "eip155:4663", asset: USDG, payTo: PAY_TO, amount: "1000000", maxTimeoutSeconds: 60, extra: { assetTransferMethod: "permit2" }, ...req }];
  let paid = false;
  const f = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    if (path === "/v1/node") return new Response(JSON.stringify({ node: "0x1", payTo: PAY_TO }));
    if ((init?.headers as Record<string, string> | undefined)?.["payment-signature"]) { paid = true; return new Response(JSON.stringify({ ok: true, credited: "1000000", balance: { available: "1000000", held: "0" }, tx: "0x" })); }
    return new Response(JSON.stringify({ error: "payment_required" }), { status: 402, headers: { "payment-required": btoa(JSON.stringify({ x402Version: 2, accepts })) } });
  }) as typeof fetch;
  return { client: new Kidou({ baseUrl: "http://node.test", account: acct, fetch: f }), paid: () => paid };
}

describe("SDK payment guard (item 9)", () => {
  it("pays when the request matches what was asked", async () => {
    const n = node({});
    await n.client.topUp("1");
    expect(n.paid()).toBe(true);
  });

  it.each([
    ["a larger amount", { amount: "500000000" }],
    ["another asset", { asset: "0x0000000000000000000000000000000000000bad" }],
    ["another chain", { network: "eip155:1" }],
    ["another recipient", { payTo: "0x00000000000000000000000000000000000000ee" }],
  ])("refuses to sign %s", async (_label, req) => {
    const n = node(req);
    await expect(n.client.topUp("1")).rejects.toMatchObject({ code: "payment_request_mismatch" });
    expect(n.paid()).toBe(false);
  });
});
