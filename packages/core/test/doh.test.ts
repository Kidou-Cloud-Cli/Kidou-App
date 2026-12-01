import { describe, expect, it, vi } from "vitest";
import { dohLookupAddress } from "../src/doh";

describe("dohLookupAddress", () => {
  it("returns the first A record from a DNS-over-HTTPS JSON answer, skipping CNAMEs", async () => {
    const fetchFn = vi.fn(async (_url: string | URL | Request) => new Response(JSON.stringify({
      Status: 0,
      Answer: [{ type: 5, data: "customer-origin.example." }, { type: 1, data: "104.20.46.209" }, { type: 1, data: "172.66.147.70" }],
    })));
    await expect(dohLookupAddress("rpc.example.com", fetchFn)).resolves.toBe("104.20.46.209");
    expect(String(fetchFn.mock.calls[0][0])).toContain("name=rpc.example.com");
  });

  it("returns IP literals unchanged without a query", async () => {
    const fetchFn = vi.fn();
    await expect(dohLookupAddress("1.1.1.1", fetchFn)).resolves.toBe("1.1.1.1");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("throws when there is no A record", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ Status: 3 })));
    await expect(dohLookupAddress("nope.example.com", fetchFn)).rejects.toThrow(/no A record/);
  });
});
