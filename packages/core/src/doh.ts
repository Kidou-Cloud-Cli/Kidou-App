// Opt-in DNS-over-HTTPS for networks whose resolver hijacks crypto hostnames (seen on the dev
// machine's ISP, 2026-11-30). Enabled with DNS_OVER_HTTPS=true; production does not need it.
import { isIP } from "node:net";
import { Agent, setGlobalDispatcher } from "undici";

const DOH_URL = "https://1.1.1.1/dns-query"; // IP literal: no lookup needed to reach it

export async function dohLookupAddress(host: string, fetchFn: typeof fetch = fetch): Promise<string> {
  if (isIP(host)) return host;
  const res = await fetchFn(`${DOH_URL}?name=${encodeURIComponent(host)}&type=A`, { headers: { accept: "application/dns-json" } });
  const body = (await res.json()) as { Answer?: { type: number; data: string }[] };
  const a = body.Answer?.find((r) => r.type === 1);
  if (!a) throw new Error(`DoH: no A record for ${host}`);
  return a.data;
}

/** Route every fetch (viem, Blockscout, Anthropic SDK) through DoH name resolution. */
export function installDohDispatcher(): void {
  const cache = new Map<string, { ip: string; exp: number }>();
  setGlobalDispatcher(new Agent({
    connect: {
      lookup(hostname, _opts, cb) {
        const hit = cache.get(hostname);
        if (hit && hit.exp > Date.now()) return cb(null, [{ address: hit.ip, family: 4 }] as any);
        dohLookupAddress(hostname)
          .then((ip) => { cache.set(hostname, { ip, exp: Date.now() + 5 * 60_000 }); cb(null, [{ address: ip, family: 4 }] as any); })
          .catch((e) => cb(e, "" as any, 4));
      },
    },
  }));
}
