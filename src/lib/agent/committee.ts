import type { GroundedFact } from "@/lib/coingecko/client";
import type { PolicyAlert } from "@/lib/agent/policy";
import type { VaultHolding } from "@/lib/coingecko/queries";
import type { SquadsProposalDraft } from "@/lib/solana/squads";
import { verifyGroundedClaims, type GroundingVerificationReport } from "@/lib/agent/verifier";

export interface CommitteeSeatTurn {
  seat: "TREASURY_ANALYST" | "RED_TEAM_CRITIC" | "DETERMINISTIC_VERIFIER";
  roleTitle: string;
  stance: "PROPOSE" | "CHALLENGE" | "RATIFY" | "VETO";
  statement: string;
  citedReceipts: string[];
  grounding: GroundingVerificationReport;
}

export interface RiskCommitteeDecision {
  consensus: "APPROVE_PROPOSAL" | "APPROVE_WITH_CAP" | "HOLD_COMPLIANT" | "HOLD_WITH_ALERTS" | "VETOED_UNGROUNDED";
  unanimousGrounded: boolean;
  totalVerifiedClaims: number;
  totalInventedClaims: number;
  turns: CommitteeSeatTurn[];
}

export function runAdversarialRiskCommittee(params: {
  overallStatus?: string;
  totalValueUsd: number;
  holdings: VaultHolding[];
  alerts: PolicyAlert[];
  proposal: SquadsProposalDraft;
  facts: GroundedFact[];
  derivedFacts: GroundedFact[];
  primaryReceiptId: string;
  depthReceiptId: string;
}): RiskCommitteeDecision {
  const { overallStatus, totalValueUsd, holdings, alerts, proposal, facts, derivedFacts, primaryReceiptId, depthReceiptId } = params;
  const top = holdings[0];
  const primaryTranche = proposal.tranches[0];

  // Seat 1: Treasury Analyst proposes concrete action backed by primary receipt
  const analystText = primaryTranche
    ? `Treasury Analyst [${primaryReceiptId}]: Vault NAV is $${Math.round(totalValueUsd).toLocaleString()}. ${primaryTranche.fromSymbol} excess is $${Math.round(primaryTranche.totalExcessUsd).toLocaleString()}, so I propose trimming $${Math.round(primaryTranche.recommendedTrancheUsd).toLocaleString()} into USDC across ${primaryTranche.trancheCount} TWAP tranche(s) under Squads v4.`
    : `Treasury Analyst [${primaryReceiptId}]: Vault NAV is $${Math.round(totalValueUsd).toLocaleString()} with top position ${top?.symbol ?? "SOL"} at ${(top?.weightPct ?? 0).toFixed(1)}%. No single-asset cap breach detected; I recommend HOLD_COMPLIANT.`;

  const analystGrounding = verifyGroundedClaims(analystText, facts, derivedFacts);

  // Seat 2: Red-Team Risk Critic adversarially challenges liquidity, slippage, and concentration tail risk
  const exitTrap = alerts.find((a) => a.rule === "EXIT_LIQUIDITY_TRAP");
  const jupGuard = primaryTranche?.jupiterGuard;
  const criticText = primaryTranche && jupGuard
    ? `Red-Team Critic [${jupGuard.receiptId}]: Counter-check on execution risk — Jupiter quotes $${Math.round(jupGuard.expectedUsdcOut).toLocaleString()} USDC for $${Math.round(jupGuard.sellUsd).toLocaleString()} (${jupGuard.deviationBps >= 0 ? "+" : ""}${jupGuard.deviationBps.toFixed(1)} bps vs CoinGecko). Enforce strict ${primaryTranche.maxSlippageBps} bps slippage ceiling before any signer approves.`
    : exitTrap
      ? `Red-Team Critic [${depthReceiptId}]: Caution — exit liquidity trap detected on treasury tail positions (top holding ${top?.symbol ?? "SOL"} = $${Math.round(top?.valueUsd ?? 0).toLocaleString()}). Any liquidation must stay bounded by TWAP tranches.`
      : `Red-Team Critic [${depthReceiptId}]: Stress test passed — top holding ${top?.symbol ?? "SOL"} ($${Math.round(top?.valueUsd ?? 0).toLocaleString()}) shows active Solana market depth with no immediate depeg or exit trap.`;

  const criticGrounding = verifyGroundedClaims(criticText, facts, derivedFacts);

  const combinedPassed =
    analystGrounding.passedStrictZeroHallucination && criticGrounding.passedStrictZeroHallucination;
  const totalVerifiedClaims =
    analystGrounding.verifiedExactCount +
    analystGrounding.verifiedDerivedCount +
    criticGrounding.verifiedExactCount +
    criticGrounding.verifiedDerivedCount;
  const totalInventedClaims = analystGrounding.ungroundedCount + criticGrounding.ungroundedCount;

  // Seat 3: Deterministic Zero-Hallucination Verifier ratifies or vetoes
  const verifierText = combinedPassed
    ? `Deterministic Verifier [${primaryReceiptId}]: Both Analyst and Red-Team statements passed SHA-256 receipt-hashed numeric consistency checks (no unmatched numeric tokens against identified evidence). Squads v4 evidence root locked.`
    : `Deterministic Verifier [${primaryReceiptId}]: VETOED — unmatched numeric tokens detected outside SHA-256 CoinGecko receipts; execution blocked.`;

  const verifierGrounding = verifyGroundedClaims(verifierText, facts, derivedFacts);

  let consensus: RiskCommitteeDecision["consensus"] = "HOLD_COMPLIANT";
  if (!combinedPassed) {
    consensus = "VETOED_UNGROUNDED";
  } else if (primaryTranche) {
    consensus =
      jupGuard && jupGuard.guardStatus !== "SAFE_TO_PROPOSE" ? "APPROVE_WITH_CAP" : "APPROVE_PROPOSAL";
  } else if (overallStatus === "ACTION_REQUIRED" || alerts.some((a) => a.severity === "CRITICAL")) {
    consensus = "HOLD_WITH_ALERTS";
  }

  return {
    consensus,
    unanimousGrounded: combinedPassed,
    totalVerifiedClaims,
    totalInventedClaims,
    turns: [
      {
        seat: "TREASURY_ANALYST",
        roleTitle: "Agent 1 · Treasury Allocation Analyst",
        stance: "PROPOSE",
        statement: analystText,
        citedReceipts: [primaryReceiptId],
        grounding: analystGrounding,
      },
      {
        seat: "RED_TEAM_CRITIC",
        roleTitle: "Agent 2 · Adversarial Red-Team Critic",
        stance: "CHALLENGE",
        statement: criticText,
        citedReceipts: jupGuard ? [jupGuard.receiptId, depthReceiptId] : [depthReceiptId],
        grounding: criticGrounding,
      },
      {
        seat: "DETERMINISTIC_VERIFIER",
        roleTitle: "Agent 3 · Zero-Hallucination Verifier",
        stance: combinedPassed ? "RATIFY" : "VETO",
        statement: verifierText,
        citedReceipts: [primaryReceiptId],
        grounding: verifierGrounding,
      },
    ],
  };
}
