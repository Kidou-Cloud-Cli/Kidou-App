export class UpstreamError extends Error {
  constructor(message: string, readonly url: string, readonly status?: number) {
    super(message);
    this.name = "UpstreamError";
  }
}

export type HttpOpts = { timeoutMs: number };

/** GET a JSON document. null on 404; UpstreamError on timeout, network error, or any other non-2xx. */
export async function fetchJson<T>(url: string, opts: HttpOpts): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json", "user-agent": "kidou/0.1" } });
    if (res.status === 404) return null;
    if (!res.ok) throw new UpstreamError(`HTTP ${res.status}`, url, res.status);
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof UpstreamError) throw e;
    throw new UpstreamError(e instanceof Error ? e.message : String(e), url);
  } finally {
    clearTimeout(timer);
  }
}
