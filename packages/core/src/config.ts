import { z } from "zod";

const empty = (v: unknown) => (v === "" ? undefined : v);
const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "must be a 0x address");
const key = z.string().regex(/^0x[0-9a-fA-F]{64}$/, "must be a 0x-prefixed 32-byte hex key");
const int = (d: number) => z.preprocess(empty, z.coerce.number().int().nonnegative().default(d));
const big = (d: bigint) => z.preprocess(empty, z.coerce.bigint().nonnegative().default(d));
const str = (d: string) => z.preprocess(empty, z.string().default(d));
const opt = <T extends z.ZodTypeAny>(t: T) => z.preprocess(empty, t.optional());
const bool = (d: boolean) => z.preprocess(empty, z.enum(["true", "false"]).default(d ? "true" : "false")).transform((v) => v === "true");

const schema = z.object({
  BRAND: str("Kidou"),
  NODE_ENV: str("development"),
  PORT: int(8787),
  HOST: str("0.0.0.0"),
  SITE_ORIGIN: str("http://localhost:8787"),
  PUBLIC_URL: str("http://localhost:8787"),
  DB_PATH: str("./kidou.db"),
  RPC_URL: str("https://rpc.mainnet.chain.robinhood.com"),
  DNS_OVER_HTTPS: bool(false),
  TRUST_PROXY: bool(false),
  PAY_TO: opt(addr),
  SETTLER_PRIVATE_KEY: opt(key),
  NODE_PRIVATE_KEY: opt(key),
  RUNPOD_API_KEY: opt(z.string()),
  GPU_CATALOG: str("./gpu-models.json"),
  GPU_MIN_MARGIN: z.preprocess(empty, z.coerce.number().min(0).default(0.2)),
  RUNPOD_FLOAT_RESERVE: z.preprocess(empty, z.coerce.number().min(0).default(0.5)),
  RUNPOD_LOW_BALANCE: z.preprocess(empty, z.coerce.number().min(0).default(5)),
  RATE_CODE: big(300n),
  RATE_BROWSER: big(1000n),
  TRIAL_MICRO: big(10_000n),
 RUNNER: z.preprocess(empty, z.enum(["local", "docker"]).default("local")),
  DOCKER_RUNTIME: z.preprocess(empty, z.enum(["runsc", "runc"]).default("runsc")),
  CODE_IMAGE: str("kidou/code:latest"),
  BROWSER_IMAGE: str("kidou/browser:latest"),
  EGRESS_PORT: int(8899),
  EGRESS_HOST: str("0.0.0.0"),
  NODE_PUBLIC_IPS: str(""),
  MAX_SESSIONS: int(20),
});

export const CHAIN_ID = 4663;
export const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168" as const;
export const USDG_DECIMALS = 6;
export const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as const;

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: Record<string, string | undefined>) {
  const e = schema.parse(env);
  return {
    brand: e.BRAND,
    production: e.NODE_ENV === "production",
    port: e.PORT,
    host: e.HOST,
    siteOrigin: e.SITE_ORIGIN,
    publicUrl: e.PUBLIC_URL,
    dbPath: e.DB_PATH,
    chainId: CHAIN_ID,
    rpcUrl: e.RPC_URL,
    dnsOverHttps: e.DNS_OVER_HTTPS,
    trustProxy: e.TRUST_PROXY,
    payTo: e.PAY_TO as `0x${string}` | undefined,
    settlerPrivateKey: e.SETTLER_PRIVATE_KEY as `0x${string}` | undefined,
    nodePrivateKey: e.NODE_PRIVATE_KEY as `0x${string}` | undefined,
    paywallEnabled: Boolean(e.PAY_TO && e.SETTLER_PRIVATE_KEY),
    runpodApiKey: e.RUNPOD_API_KEY,
    gpuEnabled: Boolean(e.RUNPOD_API_KEY),
    gpuCatalogPath: e.GPU_CATALOG,
    gpuMinMargin: e.GPU_MIN_MARGIN,
    runpodFloatReserveUsd: e.RUNPOD_FLOAT_RESERVE,
    runpodLowBalanceUsd: e.RUNPOD_LOW_BALANCE,
    rates: { code: e.RATE_CODE, browser: e.RATE_BROWSER },
    trialMicro: e.TRIAL_MICRO,
   topUpMaxMicro: 500_000_000n,
    oneShotMaxSec: 60,
    limits: { idleSec: 60, maxSessionSec: 3600, maxConcurrentPerWallet: 3, maxSessions: e.MAX_SESSIONS },
    runner: e.RUNNER,
    dockerRuntime: e.DOCKER_RUNTIME,
    codeImage: e.CODE_IMAGE,
    browserImage: e.BROWSER_IMAGE,
    egressPort: e.EGRESS_PORT,
    egressHost: e.EGRESS_HOST,
    nodePublicIps: e.NODE_PUBLIC_IPS.split(",").map((s) => s.trim()).filter(Boolean),
  };
}
