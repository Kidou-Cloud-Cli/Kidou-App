export class TtlCache<V> {
  private store = new Map<string, { v: V; exp: number }>();

  get(k: string): V | undefined {
    const e = this.store.get(k);
    if (!e) return undefined;
    if (Date.now() >= e.exp) {
      this.store.delete(k);
      return undefined;
    }
    return e.v;
  }

  set(k: string, v: V, ttlMs: number): void {
    this.store.set(k, { v, exp: Date.now() + ttlMs });
  }
}
