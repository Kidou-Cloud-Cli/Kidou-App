#!/usr/bin/env -S npx tsx
// Kidou MCP over stdio: signs every request with the local wallet key (~/.kidou/key or KIDOU_PRIVATE_KEY).
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createKidouMcpServer, sdkBackend } from "@kidou/mcp-tools";
import { Kidou, loadOrCreateKey } from "@kidou/sdk";

const baseUrl = process.env.KIDOU_URL ?? "https://kidou.cloud";
const sdk = new Kidou({ baseUrl, account: loadOrCreateKey() });
const server = createKidouMcpServer(sdkBackend(sdk), { name: process.env.BRAND ?? "Kidou", topUpUrl: `${baseUrl}/topup` });
await server.connect(new StdioServerTransport());
