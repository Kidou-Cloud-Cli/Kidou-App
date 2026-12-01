import { createPublicClient, defineChain, http, type PublicClient } from "viem";
import { CHAIN_ID } from "./config";
import { createLimiter, withRetry } from "./limiter";

export const robinhoodChain = defineChain({
  id: CHAIN_ID,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } },
  blockExplorers: { default: { name: "Blockscout", url: "https://robinhoodchain.blockscout.com" } },
});

/**
 * Public client whose every RPC request goes through one limiter (default 4 in flight)
 * and up to 3 attempts with exponential backoff from 250 ms.
 */
export function createChain(cfg: { rpcUrl: string; concurrency?: number }): { client: PublicClient; chain: typeof robinhoodChain } {
  const limit = createLimiter(cfg.concurrency ?? 4);
  const base = http(cfg.rpcUrl, { timeout: 10_000, retryCount: 0 });
  const transport: typeof base = (opts) => {
    const t = base(opts);
    return { ...t, request: ((args: any) => limit(() => withRetry(() => t.request(args)))) as typeof t.request };
  };
  const client = createPublicClient({ chain: robinhoodChain, transport, batch: { multicall: false } }) as PublicClient;
  return { client, chain: robinhoodChain };
}
