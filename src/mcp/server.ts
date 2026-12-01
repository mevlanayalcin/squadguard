import readline from "node:readline";
import fs from "node:fs";
import path from "node:path";
import { runAutonomousTreasuryAudit } from "../lib/agent/engine";
import { answerGroundedQuestion } from "../lib/agent/qa";
import { ReceiptLedger } from "../lib/coingecko/client";
import { scoutNewSolanaPools } from "../lib/coingecko/queries";
import { checkRebalanceSwapPrice } from "../lib/solana/jupiter";

const envPath = path.join(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const [k, ...rest] = trimmed.split("=");
    if (!process.env[k]) process.env[k] = rest.join("=");
  }
}

const TOOLS = [
  {
    name: "squadguard_audit_treasury",
    description:
      "Autonomously audits a Solana treasury or Squads v4 multisig vault using live CoinGecko Pro data, evaluates 6 risk policies, verifies zero invented numbers with SHA-256 receipts, and drafts a Jupiter price-checked Squads v4 rebalance proposal.",
    inputSchema: {
      type: "object",
      properties: {
        vaultAddress: { type: "string", description: "Solana base58 vault or wallet address" },
        maxSingleAssetPct: { type: "number", description: "Max single non-stable allocation % (default 35)" },
      },
      required: ["vaultAddress"],
    },
  },
  {
    name: "squadguard_price_check_swap",
    description:
      "Solana Agent Kit swap price-check guard: compares a live Jupiter Swap v1 sell quote against CoinGecko market price in bps before an agent signs or proposes a trade.",
    inputSchema: {
      type: "object",
      properties: {
        inputMint: { type: "string" },
        inputSymbol: { type: "string" },
        inputDecimals: { type: "number" },
        sellUsd: { type: "number" },
        coingeckoMarketPriceUsd: { type: "number" },
        maxDeviationBps: { type: "number" },
      },
      required: ["inputMint", "inputSymbol", "sellUsd", "coingeckoMarketPriceUsd"],
    },
  },
  {
    name: "squadguard_scout_new_pools",
    description:
      "Screens newly created Solana DEX pools via CoinGecko megafilter and classifies liquidity, FDV ratio, and honeypot/sell-side risk.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "squadguard_ask_grounded",
    description:
      "Answers a treasury risk or rebalance question about a Solana vault with SHA-256 CoinGecko receipt verification and 0 invented numbers.",
    inputSchema: {
      type: "object",
      properties: {
        vaultAddress: { type: "string" },
        question: { type: "string" },
      },
      required: ["vaultAddress", "question"],
    },
  },
];

function send(obj: unknown) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

async function handleRequest(msg: { id?: string | number; method: string; params?: Record<string, unknown> }) {
  if (msg.method === "initialize") {
    return send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "squadguard-mcp", version: "1.0.0" },
      },
    });
  }
  if (msg.method === "tools/list") {
    return send({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } });
  }
  if (msg.method === "tools/call") {
    const name = String(msg.params?.name ?? "");
    const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
    try {
      let result: unknown;
      if (name === "squadguard_audit_treasury") {
        result = await runAutonomousTreasuryAudit({
          vaultAddress: String(args.vaultAddress),
          policy: args.maxSingleAssetPct ? { maxSingleAssetPct: Number(args.maxSingleAssetPct) } : undefined,
          trigger: "MCP_TOOL",
        });
      } else if (name === "squadguard_price_check_swap") {
        const ledger = new ReceiptLedger();
        result = await checkRebalanceSwapPrice({
          inputMint: String(args.inputMint),
          inputSymbol: String(args.inputSymbol),
          inputDecimals: Number(args.inputDecimals ?? 6),
          sellUsd: Number(args.sellUsd),
          coingeckoMarketPriceUsd: Number(args.coingeckoMarketPriceUsd),
          maxDeviationBps: Number(args.maxDeviationBps ?? 150),
          ledger,
        });
      } else if (name === "squadguard_scout_new_pools") {
        const ledger = new ReceiptLedger();
        result = await scoutNewSolanaPools(ledger);
      } else if (name === "squadguard_ask_grounded") {
        result = await answerGroundedQuestion({
          vaultAddress: String(args.vaultAddress),
          question: String(args.question),
        });
      } else {
        throw new Error(`Unknown tool: ${name}`);
      }
      return send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
      });
    } catch (err) {
      return send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        },
      });
    }
  }
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed);
    handleRequest(req).catch(() => {});
  } catch {
    // ignore malformed lines
  }
});
