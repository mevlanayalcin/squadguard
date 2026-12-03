import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { runAutonomousTreasuryAudit } from "@/lib/agent/engine";
import { verifyGroundedClaims } from "@/lib/agent/verifier";
import {
  deriveSquadsV4ProposalPda,
  deriveSquadsV4TransactionPda,
  deriveSquadsV4VaultPda,
} from "@/lib/solana/squads";
import { DEFAULT_TREASURY_POLICY } from "@/lib/agent/policy";
import { inspectSquadsAccountOnMainnet } from "@/lib/solana/squads-onchain";

export const dynamic = "force-dynamic";

const MCP_TOOLS = [
  {
    name: "audit_solana_treasury",
    description:
      "Runs SquadGuard's 6-step autonomous Solana multisig treasury audit backed by SHA-256 CoinGecko receipts, 3-agent adversarial committee, and Squads v4 proposal draft.",
    inputSchema: {
      type: "object",
      properties: {
        vaultAddress: { type: "string", description: "Solana multisig or vault address" },
        maxSingleAssetPct: { type: "number", description: "Policy cap % (5..95, default 35)" },
      },
      required: ["vaultAddress"],
    },
  },
  {
    name: "verify_claim_grounding",
    description:
      "Cryptographically verifies every numeric token (sign & unit aware) in a candidate AI draft against ground-truth CoinGecko facts to block hallucinations.",
    inputSchema: {
      type: "object",
      properties: {
        draftText: { type: "string" },
        treasuryNavUsd: { type: "number" },
      },
      required: ["draftText", "treasuryNavUsd"],
    },
  },
  {
    name: "derive_squads_v4_pda",
    description:
      "Deterministically derives Squads Protocol v4 Vault, Transaction, and Proposal PDAs on Solana.",
    inputSchema: {
      type: "object",
      properties: {
        multisigAddress: { type: "string" },
        vaultIndex: { type: "number", default: 0 },
        transactionIndex: { type: "number", default: 1 },
      },
      required: ["multisigAddress"],
    },
  },
  {
    name: "inspect_squads_v4_multisig",
    description:
      "Reads live Solana Mainnet RPC getAccountInfo on a Squads v4 Multisig or Vault address, decoding Anchor threshold/members/transactionIndex and deriving the exact next Proposal PDA.",
    inputSchema: {
      type: "object",
      properties: {
        address: { type: "string", description: "Solana address or Squads v4 Multisig PDA" },
      },
      required: ["address"],
    },
  },
];

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
};

function isValidPubkey(s: string): boolean {
  try {
    new PublicKey(s);
    return s.length >= 32 && s.length <= 44;
  } catch {
    return false;
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET() {
  return NextResponse.json(
    {
      protocol: "Model Context Protocol (JSON-RPC 2.0 over HTTP)",
      server: { name: "squadguard-solana-mcp", version: "2.0.0" },
      endpoint: "/api/mcp",
      tools: MCP_TOOLS,
    },
    { headers: CORS_HEADERS }
  );
}

export async function POST(req: NextRequest) {
  let rpc: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };

  try {
    rpc = (await req.json()) as typeof rpc;
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: invalid JSON body" } },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const id = rpc?.id ?? 1;

  try {
    if (rpc.method === "initialize") {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2025-03-26",
            serverInfo: { name: "squadguard-solana-mcp", version: "2.0.0" },
            capabilities: { tools: {} },
          },
        },
        { headers: CORS_HEADERS }
      );
    }

    if (rpc.method === "tools/list") {
      return NextResponse.json(
        { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } },
        { headers: CORS_HEADERS }
      );
    }

    if (rpc.method === "tools/call") {
      const name = String(rpc.params?.name || "");
      const args = (rpc.params?.arguments || {}) as Record<string, unknown>;

      if (name === "inspect_squads_v4_multisig") {
        const address = String(args.address ?? "").trim();
        if (!isValidPubkey(address)) {
          return NextResponse.json(
            { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid Solana base58 address" } },
            { status: 400, headers: CORS_HEADERS }
          );
        }
        const inspection = await inspectSquadsAccountOnMainnet(address);
        return NextResponse.json(
          {
            jsonrpc: "2.0",
            id,
            result: { content: [{ type: "text", text: JSON.stringify(inspection, null, 2) }], structuredContent: inspection },
          },
          { headers: CORS_HEADERS }
        );
      }

      if (name === "derive_squads_v4_pda") {
        const multisig = String(args.multisigAddress ?? "").trim();
        if (!isValidPubkey(multisig)) {
          return NextResponse.json(
            { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid Solana base58 multisigAddress" } },
            { status: 400, headers: CORS_HEADERS }
          );
        }
        const rawVaultIdx = args.vaultIndex === undefined ? 0 : Number(args.vaultIndex);
        const rawTxIdx = args.transactionIndex === undefined ? 1 : Number(args.transactionIndex);
        if (!Number.isInteger(rawVaultIdx) || rawVaultIdx < 0 || rawVaultIdx > 255) {
          return NextResponse.json(
            { jsonrpc: "2.0", id, error: { code: -32602, message: "vaultIndex must be an integer between 0 and 255" } },
            { status: 400, headers: CORS_HEADERS }
          );
        }
        if (!Number.isInteger(rawTxIdx) || rawTxIdx < 1 || !Number.isSafeInteger(rawTxIdx)) {
          return NextResponse.json(
            { jsonrpc: "2.0", id, error: { code: -32602, message: "transactionIndex must be a positive safe integer" } },
            { status: 400, headers: CORS_HEADERS }
          );
        }

        const txIndex = BigInt(rawTxIdx);
        const payload = {
          multisigAddress: multisig,
          vaultPda: deriveSquadsV4VaultPda(multisig, rawVaultIdx),
          transactionPda: deriveSquadsV4TransactionPda(multisig, txIndex),
          proposalPda: deriveSquadsV4ProposalPda(multisig, txIndex),
        };
        return NextResponse.json(
          {
            jsonrpc: "2.0",
            id,
            result: { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }], structuredContent: payload },
          },
          { headers: CORS_HEADERS }
        );
      }

      if (name === "verify_claim_grounding") {
        const draftText = typeof args.draftText === "string" ? args.draftText : "";
        const nav = Number(args.treasuryNavUsd);
        if (!draftText.trim() || !Number.isFinite(nav) || nav < 0) {
          return NextResponse.json(
            { jsonrpc: "2.0", id, error: { code: -32602, message: "draftText (non-empty string) and treasuryNavUsd (non-negative finite number) are required" } },
            { status: 400, headers: CORS_HEADERS }
          );
        }
        const report = verifyGroundedClaims(
          draftText,
          [{ receiptId: "CG-R1", pointer: "$.total_value_usd", label: "Treasury NAV", value: nav, unit: "usd" }],
          []
        );
        return NextResponse.json(
          {
            jsonrpc: "2.0",
            id,
            result: { content: [{ type: "text", text: JSON.stringify(report, null, 2) }], structuredContent: report },
          },
          { headers: CORS_HEADERS }
        );
      }

      if (name === "audit_solana_treasury") {
        const vaultAddress = String(args.vaultAddress ?? "").trim();
        if (!isValidPubkey(vaultAddress)) {
          return NextResponse.json(
            { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid Solana base58 vaultAddress" } },
            { status: 400, headers: CORS_HEADERS }
          );
        }
        const rawCap =
          args.maxSingleAssetPct === undefined
            ? DEFAULT_TREASURY_POLICY.maxSingleAssetPct
            : Number(args.maxSingleAssetPct);
        if (!Number.isFinite(rawCap) || rawCap < 5 || rawCap > 95) {
          return NextResponse.json(
            { jsonrpc: "2.0", id, error: { code: -32602, message: "maxSingleAssetPct must be between 5 and 95" } },
            { status: 400, headers: CORS_HEADERS }
          );
        }

        const audit = await runAutonomousTreasuryAudit({
          vaultAddress,
          policy: { ...DEFAULT_TREASURY_POLICY, maxSingleAssetPct: rawCap },
          trigger: "MCP_TOOL",
        });
        const compact = {
          runId: audit.runId,
          vaultAddress: audit.vaultAddress,
          derivedSquadsVaultPda: audit.derivedSquadsVaultPda,
          totalValueUsd: audit.totalValueUsd,
          overallStatus: audit.overallStatus,
          riskScore: audit.riskScore,
          groundedScorePct: audit.verification.groundedScorePct,
          ungroundedCount: audit.verification.ungroundedCount,
          committeeConsensus: audit.committee?.consensus ?? "HOLD_COMPLIANT",
          evidenceRootSha256: audit.proposal.evidenceRootSha256,
        };
        return NextResponse.json(
          {
            jsonrpc: "2.0",
            id,
            result: { content: [{ type: "text", text: JSON.stringify(compact, null, 2) }], structuredContent: compact },
          },
          { headers: CORS_HEADERS }
        );
      }

      return NextResponse.json(
        { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown MCP tool: ${name}` } },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    return NextResponse.json(
      { jsonrpc: "2.0", id, error: { code: -32601, message: `Unsupported MCP method: ${rpc.method}` } },
      { status: 400, headers: CORS_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      { jsonrpc: "2.0", id, error: { code: -32603, message: err instanceof Error ? err.message : "Internal MCP error" } },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
