# Kidou

Per-second compute for AI agents: code sandboxes, real browsers and GPU models, paid in USDG on Robinhood Chain over x402.

This repository is the client side of [kidou.cloud](https://kidou.cloud): everything that runs on your machine and touches your wallet key.
Read it before you `npx` it.

| Path | npm | What it is |
|---|---|---|
| `apps/cli` | [`kidou`](https://www.npmjs.com/package/kidou) | CLI, local gateway (`npx kidou`) and terminal UI |
| `apps/mcp` | [`kidou-mcp`](https://www.npmjs.com/package/kidou-mcp) | MCP server (stdio) for Claude Code, Cursor and other MCP clients |
| `packages/sdk` | `@kidou/sdk` | TypeScript client: signs requests, streams output, pays x402, verifies receipts |
| `packages/auth` | bundled | EIP-191 request signing |
| `packages/x402` | bundled | x402 payment client (Permit2 `PermitWitnessTransferFrom` in USDG) |
| `packages/receipts` | bundled | EIP-712 receipt types and verification |
| `packages/core` | bundled | Chain config, money helpers |
| `packages/mcp-tools` | bundled | MCP tool definitions |

The server (sandbox runners, ledger, settlement) is not in this repository.

## Quick start

```bash
npx kidou            # local gateway on http://localhost:4663 + dashboard
npx kidou pricing
npx kidou run --python -- python3 -c "print(6*7)"
```

## Where your key lives

- The wallet key is `~/.kidou/key` (mode 600), created on first use, or `KIDOU_PRIVATE_KEY` if set.
  It never leaves your machine: requests are signed locally (`packages/auth/src/sign.ts`).
- Payments are Permit2 signatures for an exact USDG amount, signed locally (`packages/x402/src/client.ts`).
- The local gateway listens on loopback only, rejects foreign `Host` and `Origin` headers, and enforces your daily and
  per-request spend limits before anything is signed (`apps/cli/src/gateway.ts`).
- Every run returns an EIP-712 receipt signed by the node; the SDK verifies it (`packages/receipts`).

## Develop

```bash
npm install
npm test
npm run kidou -- pricing
```

Some integration tests need the private server and are not included here.

Docs: https://kidou.cloud/docs/ · License: MIT
