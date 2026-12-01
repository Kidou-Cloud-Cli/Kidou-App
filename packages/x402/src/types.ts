import { CHAIN_ID, PERMIT2, USDG } from "@kidou/core";

/** x402 exact-scheme Permit2 settlement proxy (verified on Robinhood Chain as x402ExactPermit2Proxy, 2026-11-30). */
export const X402_PROXY = "0x402085c248EeA27D92E8b30b2C58ed07f9E20001" as const;
export const NETWORK = `eip155:${CHAIN_ID}`;

export type PaymentRequirements = {
  scheme: "exact";
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  resource?: string;
  extra: { assetTransferMethod: "permit2" };
};

export type Permit2Authorization = {
  permitted: { token: string; amount: string };
  from: string;
  spender: string;
  nonce: string;
  deadline: string;
  witness: { to: string; validAfter: string };
};

export type PaymentPayload = {
  x402Version: 2;
  accepted: PaymentRequirements;
  payload: { signature: `0x${string}`; permit2Authorization: Permit2Authorization };
};

export const EIP712_TYPES = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "witness", type: "Witness" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
  Witness: [
    { name: "to", type: "address" },
    { name: "validAfter", type: "uint256" },
  ],
} as const;

export const EIP712_DOMAIN = { name: "Permit2", chainId: CHAIN_ID, verifyingContract: PERMIT2 } as const;

export function paymentRequirements(o: { price: bigint; payTo: string; resource?: string }): PaymentRequirements {
  return { scheme: "exact", network: NETWORK, amount: o.price.toString(), asset: USDG, payTo: o.payTo, maxTimeoutSeconds: 60, resource: o.resource, extra: { assetTransferMethod: "permit2" } };
}

export const encodeHeader = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
export function decodeHeader(h: string): unknown {
  return JSON.parse(Buffer.from(h, "base64").toString("utf8"));
}
