import { afterEach, describe, expect, it, vi } from "vitest";
import { TtlCache } from "../src/cache";

afterEach(() => vi.useRealTimers());

describe("TtlCache", () => {
  it("returns a value until its ttl passes", () => {
    vi.useFakeTimers();
    const c = new TtlCache<number>();
    c.set("a", 1, 1000);
    vi.advanceTimersByTime(999);
    expect(c.get("a")).toBe(1);
    vi.advanceTimersByTime(2);
    expect(c.get("a")).toBeUndefined();
  });
});
