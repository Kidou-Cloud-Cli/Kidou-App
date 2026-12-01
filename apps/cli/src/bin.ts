#!/usr/bin/env -S npx tsx
import { homedir } from "node:os";
import { join } from "node:path";
import { Kidou, loadOrCreateKey } from "@kidou/sdk";
import { main } from "./cli";
import { fileStore } from "./gateway";

const VERSION = "0.2.0";
const upstream = process.env.KIDOU_URL ?? "https://kidou.cloud";
const home = process.env.KIDOU_HOME ?? join(homedir(), ".kidou");
const argv = process.argv.slice(2);
const flag = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };

if (argv[0] === undefined || argv[0] === "up" || argv[0] === "start") {
  // `kidou` with no command starts the local gateway + dashboard.
  const { up } = await import("./up");
  const port = Number(flag("--port") ?? process.env.KIDOU_PORT ?? 4663);
  process.exitCode = await up({ account: loadOrCreateKey(), upstream, port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 4663, open: !argv.includes("--no-open"), home, version: VERSION });
} else if (argv[0] === "key") {
  const s = fileStore(join(home, "gateway.json")).read();
  if (s) process.stdout.write(`${s.key}\n`);
  else { process.stderr.write("No agent key yet. Run `kidou` once to start the gateway and create one.\n"); process.exitCode = 1; }
} else if (argv[0] === "--version" || argv[0] === "-v") {
  process.stdout.write(`kidou ${VERSION}\n`);
} else {
  const client = new Kidou({ baseUrl: upstream, account: loadOrCreateKey() });
  process.exitCode = await main(argv, { client, out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) });
}
