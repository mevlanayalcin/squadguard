import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { answerGroundedQuestion } from "@/lib/agent/qa";

export const dynamic = "force-dynamic";

const AskSchema = z.object({
  vaultAddress: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  question: z.string().min(2).max(400),
});

export async function POST(req: NextRequest) {
  try {
    const body = AskSchema.parse(await req.json());
    const res = await answerGroundedQuestion(body);
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Q&A failed" }, { status: 400 });
  }
}
