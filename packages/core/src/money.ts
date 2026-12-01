/** Money is integer micro-USDG (1 USDG = 1,000,000). */
export function usdg(v: number | string): bigint {
  const s = String(v).trim();
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(s);
  if (!m) throw new Error(`invalid USDG amount: ${s}`);
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
}

export function fmtUsdg(micro: bigint): string {
  const neg = micro < 0n;
  const a = neg ? -micro : micro;
  const whole = a / 1_000_000n;
  const frac = (a % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** Per started second, minimum one second. */
export function chargeFor(seconds: number, rate: bigint): bigint {
  return BigInt(Math.max(1, Math.ceil(seconds - 1e-9))) * rate;
}
