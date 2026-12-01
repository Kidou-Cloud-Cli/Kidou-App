import { describe, expect, it } from "vitest";
import { createReceiptSigner, fromJson, outputHash, receiptId, toJson, verifyReceipt, type Receipt } from "../src";

const KEY = ("0x" + "42".repeat(32)) as `0x${string}`;
const OTHER = ("0x" + "43".repeat(32)) as `0x${string}`;

const base = (): Receipt => ({
  id: receiptId(),
  account: "0x00000000000000000000000000000000000000a1",
  kind: "code",
  resource: "python",
  seconds: 3n,
  rate: 300n,
  charged: 900n,
  held: 10_000n,
  startedAt: 1_800_000_000n,
  endedAt: 1_800_000_003n,
  outputHash: outputHash([new TextEncoder().encode("42\n")]),
});

describe("receipts", () => {
  it("signs and verifies against the node address", async () => {
    const signer = createReceiptSigner(KEY);
    const r = await signer.sign(base());
    expect(await verifyReceipt(r, signer.address)).toBe(true);
  });

  it("fails when any field changes or another node is claimed", async () => {
    const signer = createReceiptSigner(KEY);
    const r = await signer.sign(base());
    expect(await verifyReceipt({ ...r, charged: 1n }, signer.address)).toBe(false);
    expect(await verifyReceipt({ ...r, resource: "node" }, signer.address)).toBe(false);
    expect(await verifyReceipt(r, createReceiptSigner(OTHER).address)).toBe(false);
  });

  it("survives a JSON round trip (bigints as strings)", async () => {
    const signer = createReceiptSigner(KEY);
    const r = await signer.sign(base());
    const json = JSON.parse(JSON.stringify(toJson(r)));
    expect(json.charged).toBe("900");
    expect(await verifyReceipt(fromJson(json), signer.address)).toBe(true);
  });

  it("hashes output chunks in order", () => {
    const e = (s: string) => new TextEncoder().encode(s);
    expect(outputHash([e("ab"), e("c")])).toBe(outputHash([e("abc")]));
    expect(outputHash([e("a")])).not.toBe(outputHash([e("b")]));
  });
});
