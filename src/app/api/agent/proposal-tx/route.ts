import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { buildProposalAttestationTx } from "@/lib/solana/squads";

export const dynamic = "force-dynamic";

const TxSchema = z.object({
  payerAddress: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  vaultAddress: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  proposalId: z.string().min(3).max(32),
  evidenceRootSha256: z.string().min(8).max(64),
  actionType: z.string().min(3).max(40),
  groundedScorePct: z.number().min(0).max(100),
});

export async function POST(req: NextRequest) {
  try {
    const body = TxSchema.parse(await req.json());
    const out = await buildProposalAttestationTx(body);
    return NextResponse.json(out);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Failed to construct tx" }, { status: 400 });
  }
}
