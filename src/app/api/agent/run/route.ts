import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runAutonomousTreasuryAudit } from "@/lib/agent/engine";
import { VERIFIED_SOLANA_VAULTS } from "@/lib/solana/vaults";

export const dynamic = "force-dynamic";

const RunSchema = z.object({
  vaultAddress: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  policy: z
    .object({
      maxSingleAssetPct: z.number().min(5).max(95).optional(),
      maxStableDepegBps: z.number().min(5).max(500).optional(),
      maxExitToLiquidityPct: z.number().min(1).max(100).optional(),
      maxJupiterDeviationBps: z.number().min(10).max(500).optional(),
    })
    .optional(),
});

export async function GET(req: NextRequest) {
  const vault = req.nextUrl.searchParams.get("vault")?.trim() || VERIFIED_SOLANA_VAULTS[1].address;
  try {
    const parsed = RunSchema.parse({ vaultAddress: vault });
    const report = await runAutonomousTreasuryAudit({ vaultAddress: parsed.vaultAddress, trigger: "MANUAL" });
    return NextResponse.json(report);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Audit failed" }, { status: 400 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = RunSchema.parse(await req.json());
    const report = await runAutonomousTreasuryAudit({
      vaultAddress: body.vaultAddress,
      policy: body.policy,
      trigger: "MANUAL",
    });
    return NextResponse.json(report);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Audit failed" }, { status: 400 });
  }
}
