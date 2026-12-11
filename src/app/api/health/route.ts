import { NextResponse } from "next/server";
import { loadLifetimeRunCount, loadRunHistory } from "@/lib/agent/engine";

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

async function pingCoinGecko(): Promise<boolean> {
  const key = process.env.COINGECKO_API_KEY?.trim();
  if (!key) return false;
  try {
    const res = await fetch("https://pro-api.coingecko.com/api/v3/ping", {
      headers: { "x-cg-pro-api-key": key },
      signal: AbortSignal.timeout(4_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function GET() {
  const [cgOkRes, slotRes] = await Promise.allSettled([
    pingCoinGecko(),
    fetchLiveSolanaSlot(),
  ]);

  const coingeckoConnected = cgOkRes.status === "fulfilled" && cgOkRes.value;
  const solanaSlot = slotRes.status === "fulfilled" ? slotRes.value : null;
  const ok = coingeckoConnected && solanaSlot !== null;
  const runs = loadRunHistory(500);
  const totalRuns = loadLifetimeRunCount();

  return NextResponse.json(
    {
      ok,
      coingeckoConnected,
      // Global API credit counters and vault NAVs intentionally redacted from public liveness endpoint
      coingeckoUsage: null,
      solanaSlot,
      loggedAutonomousRuns: totalRuns,
      retainedRuns: runs.length,
      latestRunTimestamp: runs[0]?.timestamp ?? null,
    },
    { status: ok ? 200 : 503 }
  );
}
