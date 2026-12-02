import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyGroundedClaims } from "@/lib/agent/verifier";
import type { GroundedFact } from "@/lib/coingecko/client";

export const dynamic = "force-dynamic";

const TestSchema = z.object({
  totalValueUsd: z.number().positive(),
  topSymbol: z.string().min(1).max(20).default("SOL"),
  topValueUsd: z.number().positive(),
  receiptId: z.string().default("CG-R1"),
});

export async function POST(req: NextRequest) {
  try {
    const body = TestSchema.parse(await req.json());
    const facts: GroundedFact[] = [
      { receiptId: body.receiptId, pointer: "$.data.attributes.total_value_usd", label: "Treasury NAV", value: body.totalValueUsd, unit: "usd" },
      { receiptId: body.receiptId, pointer: "$.data.attributes.balances[0].value_usd", label: `${body.topSymbol} Value`, value: body.topValueUsd, unit: "usd" },
    ];
    // Simulate a rogue LLM hallucinating two fabricated figures ($4,250,000 and 61.4%) alongside one real number
    const roguePromptText = `Rogue LLM Draft: Vault NAV is $${Math.round(body.totalValueUsd).toLocaleString()} [${body.receiptId}], but fabricated exposure of $4,250,000 (61.4%) requires an immediate unverified $980,000 transfer.`;
    const report = verifyGroundedClaims(roguePromptText, facts, []);
    return NextResponse.json({
      roguePromptText,
      circuitBreakerTriggered: !report.passedStrictZeroHallucination,
      actionTaken: report.passedStrictZeroHallucination ? "ALLOWED" : "PROPOSAL_BLOCKED_HALLUCINATION_DETECTED",
      verification: report,
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Invalid test payload" }, { status: 400 });
  }
}
