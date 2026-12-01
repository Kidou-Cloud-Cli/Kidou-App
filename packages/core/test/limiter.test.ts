import { describe, expect, it } from "vitest";
import { createLimiter } from "../src/limiter";

describe("createLimiter", () => {
  it("never runs more than N tasks at once and returns every result", async () => {
    const limit = createLimiter(2);
    let running = 0;
    let peak = 0;
    const task = (i: number) => limit(async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return i;
    });
    const out = await Promise.all([1, 2, 3, 4, 5].map(task));
    expect(out).toEqual([1, 2, 3, 4, 5]);
    expect(peak).toBe(2);
  });

  it("keeps going after a task rejects", async () => {
    const limit = createLimiter(1);
    await expect(limit(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    await expect(limit(async () => 7)).resolves.toBe(7);
  });
});
