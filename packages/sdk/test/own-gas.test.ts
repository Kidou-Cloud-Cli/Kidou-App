import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { Kidou } from "../src";

const acct = privateKeyToAccount(("0x" + "78".repeat(32)) as `0x${string}`);
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const PAY_TO = "0x00000000000000000000000000000000000000aa";

describe("SDK: users pay their own approval gas", () => {
  it("on insufficient_allowance it approves with the user's wallet and retries, never asking the node to sponsor", async () => {
    const accepts = [{ scheme: "exact", network: "eip155:4663", asset: USDG, payTo: PAY_TO, amount: "1000000", maxTimeoutSeconds: 60, extra: { assetTransferMethod: "permit2" } }];
    const paths: string[] = [];
    let approved = false;
    const f = (async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname; paths.push(path);
      if (path === "/v1/node") return new Response(JSON.stringify({ node: "0x1", payTo: PAY_TO }));
      if ((init?.headers as Record<string, string> | undefined)?.["payment-signature"]) {
        return approved
          ? new Response(JSON.stringify({ ok: true, credited: "1000000", balance: { available: "1000000", held: "0" }, tx: "0x" }))
          : new Response(JSON.stringify({ error: "insufficient_allowance" }), { status: 402 });
      }
      return new Response(JSON.stringify({ error: "payment_required" }), { status: 402, headers: { "payment-required": btoa(JSON.stringify({ x402Version: 2, accepts })) } });
    }) as typeof fetch;
    const k = new Kidou({ baseUrl: "http://node.test", account: acct, fetch: f, approvePermit2: async () => { approved = true; } });
    await k.topUp("1");
    expect(approved).toBe(true);
    expect(paths).not.toContain("/v1/sponsor-approval");
  });
});