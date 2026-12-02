import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { answerGroundedQuestion } from "@/lib/agent/qa";
import { runAutonomousTreasuryAudit } from "@/lib/agent/engine";
import { verifyGroundedClaims } from "@/lib/agent/verifier";
import type { GroundedFact } from "@/lib/coingecko/client";

export const dynamic = "force-dynamic";

const AskSchema = z.object({
  vaultAddress: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  question: z.string().min(2).max(400),
  llmProvider: z.enum(["none", "openai", "openrouter", "anthropic"]).optional().default("none"),
  llmApiKey: z.string().optional(),
  llmModel: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const body = AskSchema.parse(await req.json());
    if (!body.llmApiKey || body.llmProvider === "none") {
      const res = await answerGroundedQuestion({ vaultAddress: body.vaultAddress, question: body.question });
      return NextResponse.json(res);
    }

    // BYOK LLM Mode: gather live CoinGecko receipts first, prompt LLM strictly with receipt facts, then verify EVERY number!
    const report = await runAutonomousTreasuryAudit({ vaultAddress: body.vaultAddress, trigger: "MANUAL" });
    const balRec = report.receipts[0]?.receiptId ?? "CG-R1";
    const facts: GroundedFact[] = [
      { receiptId: balRec, pointer: "$.total_value_usd", label: "Treasury NAV", value: report.totalValueUsd, unit: "usd" },
      ...report.holdings.flatMap((h) => [
        { receiptId: balRec, pointer: `$.holdings[${h.symbol}].value_usd`, label: `${h.symbol} Value`, value: h.valueUsd, unit: "usd" as const },
        { receiptId: balRec, pointer: `$.holdings[${h.symbol}].weight_pct`, label: `${h.symbol} Weight`, value: h.weightPct, unit: "pct" as const },
        { receiptId: balRec, pointer: `$.holdings[${h.symbol}].reserve_usd`, label: `${h.symbol} DEX Depth`, value: h.topPoolReserveUsd, unit: "usd" as const },
      ]),
    ];

    const contextBlob = JSON.stringify({
      vault: report.vaultAddress,
      receiptId: balRec,
      totalValueUsd: Math.round(report.totalValueUsd),
      overallStatus: report.overallStatus,
      riskScore: report.riskScore,
      holdings: report.holdings.slice(0, 6).map((h) => ({
        symbol: h.symbol,
        valueUsd: Math.round(h.valueUsd),
        weightPct: Number(h.weightPct.toFixed(1)),
        dexReserveUsd: Math.round(h.topPoolReserveUsd),
      })),
      alerts: report.alerts.slice(0, 4).map((a) => a.headline),
    });

    const sysPrompt =
      "You are SquadGuard, a strict Solana treasury risk agent. Answer in <=3 concise sentences using ONLY numbers explicitly present in the provided JSON context. Cite the receiptId like [CG-R1]. Never invent or estimate numbers.";

    let llmText = "";
    if (body.llmProvider === "anthropic") {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": body.llmApiKey.trim(),
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: body.llmModel || "claude-3-5-haiku-latest",
          max_tokens: 260,
          system: sysPrompt,
          messages: [{ role: "user", content: `Context:\n${contextBlob}\n\nQuestion: ${body.question}` }],
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message || `Anthropic HTTP ${r.status}`);
      llmText = j?.content?.[0]?.text ?? "";
    } else {
      const endpoint =
        body.llmProvider === "openrouter"
          ? "https://openrouter.ai/api/v1/chat/completions"
          : "https://api.openai.com/v1/chat/completions";
      const r = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${body.llmApiKey.trim()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: body.llmModel || (body.llmProvider === "openrouter" ? "openai/gpt-4o-mini" : "gpt-4o-mini"),
          temperature: 0.1,
          max_tokens: 260,
          messages: [
            { role: "system", content: sysPrompt },
            { role: "user", content: `Context:\n${contextBlob}\n\nQuestion: ${body.question}` },
          ],
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message || `LLM HTTP ${r.status}`);
      llmText = j?.choices?.[0]?.message?.content ?? "";
    }

    const verification = verifyGroundedClaims(llmText, facts);
    return NextResponse.json({
      question: body.question,
      answer: llmText,
      verification,
      receiptIds: report.receipts.map((r) => r.receiptId),
      mode: "BYOK_LLM_VERIFIED",
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Q&A failed" }, { status: 400 });
  }
}
