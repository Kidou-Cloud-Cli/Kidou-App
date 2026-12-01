import { erc20Abi, maxUint256, type LocalAccount, type WalletClient } from "viem";
import { PERMIT2, USDG } from "@kidou/core";
import { EIP712_DOMAIN, EIP712_TYPES, X402_PROXY, decodeHeader, encodeHeader, type PaymentPayload, type PaymentRequirements } from "./types";

/** Sign an x402 Permit2 payment for the given requirements. Overrides exist for tests. */
export async function signPayment(
  account: Pick<LocalAccount, "address" | "signTypedData">,
  req: PaymentRequirements,
  o: { deadline?: number; validAfter?: number; nonce?: bigint; amount?: bigint; to?: `0x${string}` } = {},
): Promise<PaymentPayload> {
  const now = Math.floor(Date.now() / 1000);
  const message = {
    permitted: { token: req.asset as `0x${string}`, amount: o.amount ?? BigInt(req.amount) },
    spender: X402_PROXY,
    nonce: o.nonce ?? BigInt(`0x${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`),
    deadline: BigInt(o.deadline ?? now + req.maxTimeoutSeconds),
    witness: { to: o.to ?? (req.payTo as `0x${string}`), validAfter: BigInt(o.validAfter ?? now - 30) },
  };
  const signature = await account.signTypedData({ domain: EIP712_DOMAIN, types: EIP712_TYPES, primaryType: "PermitWitnessTransferFrom", message });
  return {
    x402Version: 2,
    accepted: req,
    payload: {
      signature,
      permit2Authorization: {
        permitted: { token: message.permitted.token, amount: message.permitted.amount.toString() },
        from: account.address, spender: X402_PROXY, nonce: message.nonce.toString(), deadline: message.deadline.toString(),
        witness: { to: message.witness.to, validAfter: message.witness.validAfter.toString() },
      },
    },
  };
}

/** One-time approval so Permit2 can move the payer's USDG. */
export async function approvePermit2(wallet: WalletClient & { account: LocalAccount }) {
  return wallet.writeContract({ address: USDG, abi: erc20Abi, functionName: "approve", args: [PERMIT2, maxUint256], account: wallet.account, chain: wallet.chain });
}

/** Fetch a paid URL: on 402, sign the requested payment and retry once. */
export async function payAndFetch(url: string, account: Pick<LocalAccount, "address" | "signTypedData">, init: RequestInit = {}): Promise<Response> {
  const first = await fetch(url, init);
  if (first.status !== 402) return first;
  const required = decodeHeader(first.headers.get("payment-required") ?? "") as { accepts: PaymentRequirements[] };
  const payload = await signPayment(account, required.accepts[0]);
  return fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), "payment-signature": encodeHeader(payload) } });
}
