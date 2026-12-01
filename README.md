<p align="center">
  <a href="https://kidou.cloud"><img src=".github/assets/banner.png" alt="Kidou: your agent rents compute by the second" width="100%"></a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/kidou"><img src="https://img.shields.io/npm/v/kidou?label=kidou&color=ff2a1f&labelColor=0a0a0a" alt="kidou on npm"></a>
  <a href="https://www.npmjs.com/package/kidou-mcp"><img src="https://img.shields.io/npm/v/kidou-mcp?label=kidou-mcp&color=ff2a1f&labelColor=0a0a0a" alt="kidou-mcp on npm"></a>
  <img src="https://img.shields.io/badge/chain-Robinhood%20Chain-f4f1ea?labelColor=0a0a0a" alt="Robinhood Chain">
  <img src="https://img.shields.io/badge/payments-x402%20%C2%B7%20USDG-f4f1ea?labelColor=0a0a0a" alt="x402 USDG">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-f4f1ea?labelColor=0a0a0a" alt="MIT"></a>
</p>

<p align="center">
  <b>Code sandboxes, real browsers and GPU models that AI agents start, pay for and verify on their own.</b><br>
  Metered by the second in USDG on Robinhood Chain. No sign-up, no API key, a signed receipt for every run.
</p>

<p align="center">
  <a href="https://kidou.cloud">Website</a> ·
  <a href="https://kidou.cloud/docs/">Docs</a> ·
  <a href="https://kidou.cloud/pricing/">Pricing</a> ·
  <a href="https://kidou.cloud/app/">Web app</a>
</p>

---

## Quick start

```bash
npx kidou
```

That's the whole setup. It creates a wallet key on your machine, starts a **local gateway** on `http://localhost:4663` and opens a **dashboard** in your browser. Claim the free trial (0.01 USDG) there, copy your agent key, and point any agent at localhost.

```bash
curl http://localhost:4663/v1/run \
  -H "Authorization: Bearer $(npx kidou key)" \
  -H "content-type: application/json" \
  -d '{"kind":"code","runtime":"python","cmd":"python3 -c \"print(6*7)\"","maxSeconds":10}'
```

```jsonc
{
  "stdout": "42\n",
  "exitCode": 0,
  "receipt": { "seconds": "1", "rate": "300", "charged": "300", "outputHash": "0x…", "signature": "0x…" },
  "balance": { "available": "9700", "held": "0" }
}
```

Amounts are in micro-USDG (6 decimals): `300` = 0.0003 USDG.

## What you get

| | Rate | Notes |
|---|---|---|
| **Code sandbox** | 0.0003 USDG/s | Python 3.12, Node 22, shell. gVisor isolation, no network. |
| **Real browser** | 0.001 USDG/s | Headless Chromium with filtered egress: `goto`, `click`, `type`, `wait`, `text`, `screenshot`. |
| **GPU run** | 0.0012 USDG/s | `qwen2.5-7b-instruct`, `flux-schnell`. Execution time only; queue, cold starts and failed jobs are free. |

Billing is per started second, one second minimum. Unused budget goes back to your balance. Live rates: [kidou.cloud/pricing](https://kidou.cloud/pricing/).

## Connect your agent

<details open>
<summary><b>Claude Code / any MCP client</b></summary>

```bash
claude mcp add kidou -- npx -y kidou-mcp
```

```json
{ "mcpServers": { "kidou": { "command": "npx", "args": ["-y", "kidou-mcp"] } } }
```

Tools: `run_code`, `browse`, `gpu_run`, `balance`, `pricing`.
</details>

<details>
<summary><b>Python</b> (through the local gateway)</summary>

```python
import os, requests

r = requests.post(
    "http://localhost:4663/v1/run",
    headers={"Authorization": f"Bearer {os.environ['KIDOU_KEY']}"},
    json={"kind": "code", "runtime": "python", "cmd": "python3 -c 'print(6*7)'", "maxSeconds": 10},
)
print(r.json()["stdout"])
```
</details>

<details>
<summary><b>TypeScript SDK</b> (signs requests itself, no gateway needed)</summary>

```ts
import { Kidou, loadOrCreateKey } from "@kidou/sdk";

const k = new Kidou({ baseUrl: "https://kidou.cloud", account: loadOrCreateKey() });
await k.trial();
const s = await k.open({ kind: "code", runtime: "python", budget: "0.01" });
await k.exec(s.id, "python3 -c 'print(6*7)'", (_, text) => process.stdout.write(text));
const done = await k.stop(s.id);
console.log(await k.verifyReceipt(done.receipt)); // true
```
</details>

<details>
<summary><b>One-off CLI commands</b></summary>

```bash
npx kidou pricing
npx kidou run --python -- python3 -c "print(6*7)"
npx kidou browse https://example.com --text
npx kidou balance
```
</details>

## The local gateway

<img src=".github/assets/gateway.png" alt="npx kidou starts a local gateway" width="100%">

`npx kidou` runs a small server on your machine that speaks the normal `/v1/*` API. Agents call it with a **local agent key**; the gateway signs each request with your wallet and forwards it to kidou.cloud.

- **Spend limits.** A daily cap and a per-request cap (defaults 1 and 0.25 USDG). The gateway works out each call's worst case *before* signing and answers `403 local_limit` if it would go over.
- **Dashboard.** Balance, free trial, a playground for code, browser and GPU runs, a live request log, sessions, limits, top up, and your agent key (reveal, copy, rotate).
- **Terminal UI.** `o` dashboard · `k` agent key · `b` balance · `c` connect snippets · `q` quit.
- **Options.** `kidou up --port 4663 --no-open`, `KIDOU_URL` for another node, `KIDOU_HOME` for another key folder.

## How a paid call works

```mermaid
sequenceDiagram
    participant A as Agent
    participant K as Kidou node
    participant C as Robinhood Chain
    A->>K: POST /v1/run
    K-->>A: 402 Payment Required (exact USDG price)
    A->>A: sign Permit2 transfer with its own key
    A->>K: retry with payment signature
    K->>C: settle USDG
    K-->>A: 200 output + EIP-712 receipt
```

With a balance (top-up or trial), signed requests skip the 402 round trip and are billed per second from the balance.

## Security model

Everything that touches your key is in this repository, so you can check it before running it.

| | Where |
|---|---|
| The wallet key lives in `~/.kidou/key` (mode 600), or `KIDOU_PRIVATE_KEY`. It is never sent anywhere. | [`packages/sdk/src/keys.ts`](packages/sdk/src/keys.ts) |
| Requests are signed locally (EIP-191): method, path, timestamp, nonce, body hash. | [`packages/auth/src/sign.ts`](packages/auth/src/sign.ts) |
| Payments are Permit2 signatures for an exact USDG amount to the node's `payTo`. | [`packages/x402/src/client.ts`](packages/x402/src/client.ts) |
| The gateway binds to loopback only and rejects foreign `Host` and `Origin` headers (no DNS rebinding, no drive-by websites). | [`apps/cli/src/gateway.ts`](apps/cli/src/gateway.ts) |
| Agents get a local key, never the wallet. The dashboard uses a one-time token from the URL fragment. | [`apps/cli/src/gateway.ts`](apps/cli/src/gateway.ts) |
| Every run returns an EIP-712 receipt signed by the node; the SDK verifies it. | [`packages/receipts`](packages/receipts) |

Found a problem? Open an issue, or for anything sensitive contact us through [kidou.cloud](https://kidou.cloud) instead of a public issue.

## Verify it yourself

You don't have to take our word for it. Every number below comes from public endpoints on the live node.

| Check | How |
|---|---|
| Node identity, payments, GPU | [`GET /v1/node`](https://kidou.cloud/v1/node): `gpu` is `true` only when at least one GPU model has a live endpoint. |
| Public ledger | [`GET /v1/stats`](https://kidou.cloud/v1/stats): sessions, seconds, USDG paid, recent receipts. |
| A real run | [`GET /v1/receipts/0xe5bf…eb70`](https://kidou.cloud/v1/receipts/0xe5bf53611c23574e3791b268bb3cc4d8d530a04429aca8192fef21a2d9faeb70): Python 3.12 in a sandbox, 1 s, 0.0003 USDG, signed by the node. |
| A real GPU run | [`GET /v1/receipts/0x8cea…b7ec`](https://kidou.cloud/v1/receipts/0x8cea03d57003d386c6223f4aa177ae50d32a2070f76a3a075f73631a068fb7ec): `qwen2.5-7b-instruct` on a serverless GPU, 1 s of execution, 0.0012 USDG, signed by the node. The ~2 min cold start was not charged. |
| Run one yourself | `npx kidou run --python -- python3 -c "print(6*7)"` (a new wallet gets the free trial). |

The `node` address (`0x26F5…5E4d`) is the node's **signing key** for EIP-712 receipts, an ordinary account, not a contract, so it has no bytecode by design. Verify a receipt's signature with `verifyReceipt` from `@kidou/sdk` or any EIP-712 library.

## Repository

```
apps/
  cli/          kidou: CLI, local gateway, terminal UI       → npm: kidou
  mcp/          MCP server (stdio)                          → npm: kidou-mcp
packages/
  sdk/          TypeScript client                           → npm: @kidou/sdk
  auth/         request signing
  x402/         x402 payment client
  receipts/     EIP-712 receipt types and verification
  core/         chain config, money helpers
  mcp-tools/    MCP tool definitions
```

The node itself (sandbox runners, ledger, settlement) is not in this repository.

## Develop

```bash
npm install
npm test                 # 48 tests
npm run kidou -- pricing # run the CLI from source
```

Requires Node 20.18 or newer. A few integration tests need the private node and are not included here.

## License

[MIT](LICENSE) © Kidou
