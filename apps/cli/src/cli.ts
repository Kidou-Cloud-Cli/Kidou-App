import { Kidou, KidouError } from "@kidou/sdk";

type IO = { client: Kidou; out: (s: string) => void; err: (s: string) => void };

const USAGE = `Kidou: per-second compute for AI agents, paid in USDG.

usage:
  kidou                                          start the local gateway + dashboard (http://localhost:4663)
  kidou up [--port 4663] [--no-open]             same, with options
  kidou key                                      print the local agent key for the gateway
  kidou run [--python|--node|--shell] [--budget 0.01] -- <command...>
  kidou browse <url> [--text] [--screenshot out.png] [--budget 0.01]
  kidou gpu <model> <prompt> [--max 0.05]       kidou gpu models
  kidou topup <amount>                           (USDG, 1-500, paid over x402)
  kidou balance | trial | sessions | login | pricing
  kidou verify <session-id>
`;

export const usdgStr = (micro: string | bigint) => {
  const m = BigInt(micro);
  const whole = m / 1_000_000n;
  const frac = (m % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""}`;
};

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const quote = (t: string) => (/^[\w@%+=:,./-]+$/.test(t) ? t : `'${t.replace(/'/g, `'\\''`)}'`);

async function ensureFunds(io: IO) {
  const b = await io.client.balance();
  if (BigInt(b.available) === 0n) {
    const t = await io.client.trial();
    if (t.granted) io.err(`claimed the free trial: ${t.amount} USDG\n`);
  }
}

function explain(io: IO, e: unknown): number {
  if (e instanceof KidouError) {
    if (e.code === "insufficient_balance") io.err("Balance too low for that budget. Top up with: kidou topup 1\n");
    else if (e.code === "too_many_sessions") io.err("You already have 3 sessions running. Stop one first.\n");
    else io.err(`error: ${e.code}\n`);
    return 1;
  }
  io.err(`error: ${(e as Error).message}\n`);
  return 1;
}

export async function main(argv: string[], io: IO): Promise<number> {
  const [cmd, ...rest] = argv;
  try {
    switch (cmd) {
      case "run": {
        const dash = rest.indexOf("--");
        const opts = dash >= 0 ? rest.slice(0, dash) : rest;
        const words = dash >= 0 ? rest.slice(dash + 1) : [];
        if (!words.length) { io.err(USAGE); return 2; }
        const runtime = opts.includes("--python") ? "python" : opts.includes("--node") ? "node" : "shell";
        await ensureFunds(io);
        const s = await io.client.open({ kind: "code", runtime, budget: flag(opts, "--budget") ?? "0.01" });
        let exit: { code: number | null } = { code: null };
        const onInt = () => void io.client.stop(s.id).finally(() => process.exit(130));
        process.once("SIGINT", onInt);
        try {
          exit = await io.client.exec(s.id, words.map(quote).join(" "), (w, t) => (w === "stdout" ? io.out(t) : io.err(t)));
        } finally {
          process.off("SIGINT", onInt);
          const done = await io.client.stop(s.id);
          io.err(`receipt ${done.receipt.id.slice(0, 10)}… · ${done.seconds}s · charged ${usdgStr(done.charged)} USDG\n`);
        }
        return exit.code ?? 1;
      }
      case "browse": {
        const url = rest[0];
        if (!url) { io.err(USAGE); return 2; }
        await ensureFunds(io);
        const s = await io.client.open({ kind: "browser", budget: flag(rest, "--budget") ?? "0.01" });
        try {
          const actions: any[] = [{ type: "goto", url }];
          if (rest.includes("--text")) actions.push({ type: "text" });
          const shot = flag(rest, "--screenshot");
          if (shot) actions.push({ type: "screenshot" });
          const { results } = await io.client.browse(s.id, actions);
          for (const r of results) {
            if (!r.ok) { io.err(`action failed: ${r.error}\n`); continue; }
            if (r.value?.png && shot) { (await import("node:fs")).writeFileSync(shot, Buffer.from(r.value.png, "base64")); io.out(`saved ${shot}\n`); }
            else if (typeof r.value === "string") io.out(r.value + "\n");
            else if (r.value) io.out(JSON.stringify(r.value) + "\n");
          }
        } finally {
          const done = await io.client.stop(s.id);
          io.err(`receipt ${done.receipt.id.slice(0, 10)}… · ${done.seconds}s · charged ${usdgStr(done.charged)} USDG\n`);
        }
        return 0;
      }
      case "gpu": {
        if (rest[0] === "models") { for (const m of await io.client.gpuModels()) io.out(`${m.id}\t${m.kind}\t${m.rate} USDG/s\n`); return 0; }
        const [model, ...prompt] = rest.filter((x, i, a) => x !== "--max" && a[i - 1] !== "--max");
        if (!model || !prompt.length) { io.err(USAGE); return 2; }
        await ensureFunds(io);
        const r = await io.client.gpuRun(model, { prompt: prompt.join(" ") }, flag(rest, "--max") ?? "0.05");
        io.out((typeof r.output === "string" ? r.output : JSON.stringify(r.output, null, 2)) + "\n");
        io.err(`receipt · ${r.receipt.seconds}s · charged ${usdgStr(r.receipt.charged)} USDG\n`);
        return 0;
      }
      case "topup": {
        if (!rest[0]) { io.err(USAGE); return 2; }
        const r = await io.client.topUp(rest[0]);
        io.out(`credited ${usdgStr(r.credited)} USDG · balance ${usdgStr(r.balance.available)} USDG · tx ${r.tx}\n`);
        return 0;
      }
      case "balance": {
        const b = await io.client.balance();
        io.out(`account   ${io.client.address}\navailable ${usdgStr(b.available)} USDG\nheld      ${usdgStr(b.held)} USDG\n`);
        return 0;
      }
      case "trial": { const t = await io.client.trial(); io.out(t.granted ? `trial granted: ${t.amount} USDG\n` : "trial already used\n"); return 0; }
      case "sessions": {
        for (const s of await io.client.sessions()) io.out(`${s.id.slice(0, 12)}  ${s.kind.padEnd(7)} ${s.status.padEnd(8)} ${String(s.seconds).padStart(5)}s  ${usdgStr(s.charged)} USDG\n`);
        return 0;
      }
      case "verify": {
        const s = await io.client.get(rest[0] ?? "");
        const ok = s.receipt ? await io.client.verifyReceipt(s.receipt) : false;
        io.out(ok ? "receipt signature valid\n" : "receipt INVALID or missing\n");
        return ok ? 0 : 1;
      }
      case "login": { const t = await io.client.login(); io.out(`${t.token}\nexpires ${t.expiresAt}\n`); return 0; }
      case "pricing": { io.out(JSON.stringify(await io.client.pricing(), null, 2) + "\n"); return 0; }
      default:
        io.err(USAGE);
        return 2;
    }
  } catch (e) {
    return explain(io, e);
  }
}
