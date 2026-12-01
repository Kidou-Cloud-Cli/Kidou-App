import { createHash, randomBytes } from "node:crypto";
import { getAddress, isAddressEqual, recoverTypedDataAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const RECEIPT_DOMAIN = { name: "Kidou", version: "1", chainId: 4663 } as const;
export const RECEIPT_TYPES = {
  Receipt: [
    { name: "id", type: "bytes32" },
    { name: "account", type: "address" },
    { name: "kind", type: "string" },
    { name: "resource", type: "string" },
    { name: "seconds", type: "uint64" },
    { name: "rate", type: "uint64" },
    { name: "charged", type: "uint64" },
    { name: "held", type: "uint64" },
    { name: "startedAt", type: "uint64" },
    { name: "endedAt", type: "uint64" },
    { name: "outputHash", type: "bytes32" },
  ],
} as const;

export type Hex32 = `0x${string}`;
export type Receipt = {
  id: Hex32; account: `0x${string}`; kind: "code" | "browser" | "gpu" | string; resource: string;
  seconds: bigint; rate: bigint; charged: bigint; held: bigint; startedAt: bigint; endedAt: bigint; outputHash: Hex32;
};
export type SignedReceipt = Receipt & { node: `0x${string}`; signature: `0x${string}` };

export const receiptId = (): Hex32 => `0x${randomBytes(32).toString("hex")}`;

export function outputHash(chunks: Uint8Array[]): Hex32 {
  const h = createHash("sha256");
  for (const c of chunks) h.update(c);
  return `0x${h.digest("hex")}`;
}

export function createReceiptSigner(privateKey: `0x${string}`) {
  const account = privateKeyToAccount(privateKey);
  return {
    address: account.address,
    async sign(r: Receipt): Promise<SignedReceipt> {
      const message = { ...r, account: getAddress(r.account) };
      const signature = await account.signTypedData({ domain: RECEIPT_DOMAIN, types: RECEIPT_TYPES, primaryType: "Receipt", message });
      return { ...message, node: account.address, signature };
    },
  };
}

export type ReceiptSigner = ReturnType<typeof createReceiptSigner>;

/** True when the receipt was signed by `nodeAddress` and no field was changed. */
export async function verifyReceipt(r: SignedReceipt, nodeAddress: string): Promise<boolean> {
  try {
    const { node: _n, signature, ...message } = r;
    const signer = await recoverTypedDataAddress({ domain: RECEIPT_DOMAIN, types: RECEIPT_TYPES, primaryType: "Receipt", message, signature });
    return isAddressEqual(signer, nodeAddress as `0x${string}`);
  } catch {
    return false;
  }
}

const BIG = ["seconds", "rate", "charged", "held", "startedAt", "endedAt"] as const;

export function toJson(r: SignedReceipt): Record<string, string> {
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : String(v)]));
}

export function fromJson(j: Record<string, string>): SignedReceipt {
  const r: any = { ...j };
  for (const k of BIG) r[k] = BigInt(j[k]);
  return r as SignedReceipt;
}
