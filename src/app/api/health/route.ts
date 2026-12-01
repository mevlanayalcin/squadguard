import { NextResponse } from "next/server";
import { fetchKeyCredits } from "@/lib/coingecko/queries";
import { loadRunHistory } from "@/lib/agent/engine";

export const dynamic = "force-dynamic";

export async function GET() {
  const [cgRes, slotRes] = await Promise.allSettled([
    fetchKeyCredits(),
    fetch(process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot", params: [] }),
      signal: AbortSignal.timeout(6_000),
    }).then((r) => r.json()),
  ]);

  const runs = loadRunHistory(20);
  return NextResponse.json({
    ok: true,
    coingeckoUsage: cgRes.status === "fulfilled" ? cgRes.value : null,
    solanaSlot: slotRes.status === "fulfilled" ? slotRes.value?.result ?? null : null,
    loggedAutonomousRuns: runs.length,
    latestRun: runs[0] ?? null,
  });
}
