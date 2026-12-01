import { createWalletClient, erc20Abi, http, parseAbi, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PERMIT2, USDG, robinhoodChain } from "@kidou/core";
import { X402_PROXY } from "./types";
import { SettlementPending } from "./pending";
import type { ChainReads, Verified } from "./verify";

// settle(PermitTransferFrom permit, address owner, Witness witness, bytes signature) on the x402 proxy (x402 spec v2, exact/EVM).
const proxyAbi = parseAbi([
  "struct TokenPermissions { address token; uint256 amount; }",
  "struct PermitTransferFrom { TokenPermissions permitted; uint256 nonce; uint256 deadline; }",
  "struct Witness { address to; uint256 validAfter; }",
  "function settle(PermitTransferFrom permit, address owner, Witness witness, bytes signature)",
]);

export function chainReads(client: PublicClient): ChainReads {
  return {
    allowance: (owner) => client.readContract({ address: USDG, abi: erc20Abi, functionName: "allowance", args: [owner, PERMIT2] }),
    balance: (owner) => client.readContract({ address: USDG, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
  };
}

/** Settles from a gas-only hot wallet; USDG moves from the payer straight to payTo via Permit2. */
export function createSettler(o: { privateKey: `0x${string}`; rpcUrl: string; client: PublicClient }) {
  const account = privateKeyToAccount(o.privateKey);
  const wallet = createWalletClient({ account, chain: robinhoodChain, transport: http(o.rpcUrl) });
  return {
    address: account.address,
    async settle(v: Verified): Promise<{ txHash: `0x${string}` }> {
      const a = v.payload.payload.permit2Authorization;
      const hash = await wallet.writeContract({
        address: X402_PROXY,
        abi: proxyAbi,
        functionName: "settle",
        args: [
          { permitted: { token: a.permitted.token as `0x${string}`, amount: BigInt(a.permitted.amount) }, nonce: BigInt(a.nonce), deadline: BigInt(a.deadline) },
          v.payer,
          { to: a.witness.to as `0x${string}`, validAfter: BigInt(a.witness.validAfter) },
          v.payload.payload.signature,
        ],
      });
      const receipt = await o.client.waitForTransactionReceipt({ hash, timeout: 60_000 }).catch(() => null);
      if (!receipt) throw new SettlementPending(hash);
      if (receipt.status !== "success") throw new Error(`settle reverted: ${hash}`);
      return { txHash: hash };
    },
  };
}
