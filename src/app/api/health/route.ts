import { NextResponse } from "next/server";
import { fetchKeyCredits } from "@/lib/coingecko/queries";
import { loadRunHistory } from "@/lib/agent/engine";

export const dynamic = "force-dynamic";

const MAINNET_RPC_POOL = [
  process.env.SOLANA_RPC_URL?.trim(),
  "https://solana-rpc.publicnode.com",
  "https://api.mainnet-beta.solana.com",
].filter((x): x is string => Boolean(x));

async function fetchLiveSolanaSlot(): Promise<number | null> {
  for (const rpcUrl of Array.from(new Set(MAINNET_RPC_POOL))) {
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot", params: [] }),
        signal: AbortSignal.timeout(4_000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { result?: number };
      if (typeof json.result === "number") return json.result;
    } catch {
      // failover to next RPC
    }
  }
  return null;
}

export async function GET() {
  const [cgRes, slotRes] = await Promise.allSettled([
    fetchKeyCredits(),
    fetchLiveSolanaSlot(),
  ]);

  const runs = loadRunHistory(5000);
  return NextResponse.json({
    ok: true,
    coingeckoUsage: cgRes.status === "fulfilled" ? cgRes.value : null,
    solanaSlot: slotRes.status === "fulfilled" ? slotRes.value : null,
    loggedAutonomousRuns: runs.length,
    latestRun: runs[0] ?? null,
  });
}
