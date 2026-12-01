import type { GroundedFact } from "../coingecko/client";
import type { NewsCatalyst, VaultHolding } from "../coingecko/queries";

export interface TreasuryPolicy {
  maxSingleAssetPct: number;       // default 35% (non-stable)
  maxStableDepegBps: number;       // default 30 bps from $1.00
  maxRwaBasisBps: number;          // default 100 bps from composite
  maxExitToLiquidityPct: number;   // default 15% of DEX pool reserve
  minGtScore: number;              // default 60
  maxTop10ExLpPct: number;         // default 55% (SPL only)
  maxJupiterDeviationBps: number;  // default 150 bps
}

export const DEFAULT_TREASURY_POLICY: TreasuryPolicy = {
  maxSingleAssetPct: 35,
  maxStableDepegBps: 30,
  maxRwaBasisBps: 100,
  maxExitToLiquidityPct: 15,
  minGtScore: 60,
  maxTop10ExLpPct: 55,
  maxJupiterDeviationBps: 150,
};

export interface PolicyAlert {
  id: string;
  rule:
    | "CONCENTRATION_DRIFT"
    | "STABLECOIN_DEPEG"
    | "RWA_BASIS_DRIFT"
    | "EXIT_LIQUIDITY_TRAP"
    | "SPL_SECURITY_RISK"
    | "CATALYST_ALERT";
  severity: "CRITICAL" | "WARN" | "INFO";
  symbol: string;
  mint?: string;
  headline: string;
  detail: string;
  excessUsd?: number;
}

export interface PolicyEvaluationResult {
  overallStatus: "COMPLIANT" | "ATTENTION" | "ACTION_REQUIRED";
  riskScore: number;
  alerts: PolicyAlert[];
  rebalanceCandidates: Array<{
    holding: VaultHolding;
    excessUsd: number;
    targetWeightPct: number;
    trancheCount: number;
    recommendedTrancheUsd: number;
  }>;
  derivedFacts: GroundedFact[];
}

export function evaluateTreasuryPolicy(params: {
  totalValueUsd: number;
  holdings: VaultHolding[];
  catalysts: NewsCatalyst[];
  policy: TreasuryPolicy;
  balancesReceiptId: string;
  liquidityReceiptId: string;
}): PolicyEvaluationResult {
  const { totalValueUsd, holdings, catalysts, policy, balancesReceiptId, liquidityReceiptId } = params;
  const alerts: PolicyAlert[] = [];
  const derivedFacts: GroundedFact[] = [];
  const rebalanceCandidates: PolicyEvaluationResult["rebalanceCandidates"] = [];
  let riskPoints = 0;

  // Register policy thresholds themselves as explicit policy-config facts so referencing them in memos verifies cleanly
  derivedFacts.push(
    { receiptId: balancesReceiptId, pointer: "$.policy.maxSingleAssetPct", label: "Policy Concentration Cap", value: policy.maxSingleAssetPct, unit: "pct" },
    { receiptId: balancesReceiptId, pointer: "$.policy.maxStableDepegBps", label: "Policy Stable Depeg Cap", value: policy.maxStableDepegBps, unit: "bps" },
    { receiptId: balancesReceiptId, pointer: "$.policy.maxExitToLiquidityPct", label: "Policy Exit Depth Cap", value: policy.maxExitToLiquidityPct, unit: "pct" },
    { receiptId: balancesReceiptId, pointer: "$.policy.maxJupiterDeviationBps", label: "Policy Jupiter Guard Cap", value: policy.maxJupiterDeviationBps, unit: "bps" }
  );

  for (const h of holdings) {
    derivedFacts.push({
      receiptId: balancesReceiptId,
      pointer: `$.derived.weight_pct[${h.symbol}]`,
      label: `${h.symbol} Portfolio Weight`,
      value: h.weightPct,
      unit: "pct",
    });

    // Rule 1: Single-Asset Concentration Drift (non-stablecoins)
    if (!h.isStablecoin && h.weightPct > policy.maxSingleAssetPct) {
      const targetUsd = totalValueUsd * (policy.maxSingleAssetPct / 100);
      const excessUsd = Math.max(0, h.valueUsd - targetUsd);
      derivedFacts.push({
        receiptId: balancesReceiptId,
        pointer: `$.derived.excess_usd[${h.symbol}]`,
        label: `${h.symbol} Excess Above Cap`,
        value: excessUsd,
        unit: "usd",
      });

      const safeTranche = Math.max(
        5_000,
        Math.min(excessUsd, h.topPoolReserveUsd > 0 ? h.topPoolReserveUsd * 0.025 : 25_000, 50_000)
      );
      const trancheCount = Math.max(1, Math.ceil(excessUsd / safeTranche));
      derivedFacts.push({
        receiptId: liquidityReceiptId || balancesReceiptId,
        pointer: `$.derived.tranche_usd[${h.symbol}]`,
        label: `${h.symbol} Safe Rebalance Tranche`,
        value: safeTranche,
        unit: "usd",
      });

      const isSevere = h.weightPct >= policy.maxSingleAssetPct + 15;
      riskPoints += isSevere ? 38 : 22;
      alerts.push({
        id: `conc-${h.mint.slice(0, 8)}`,
        rule: "CONCENTRATION_DRIFT",
        severity: isSevere ? "CRITICAL" : "WARN",
        symbol: h.symbol,
        mint: h.mint,
        headline: `${h.symbol} exceeds ${policy.maxSingleAssetPct}% concentration cap (${h.weightPct.toFixed(1)}%)`,
        detail: `Holding value $${Math.round(h.valueUsd).toLocaleString()} is $${Math.round(excessUsd).toLocaleString()} over policy cap. Recommend trimming in ${trancheCount} TWAP tranche(s) of $${Math.round(safeTranche).toLocaleString()} to USDC.`,
        excessUsd,
      });

      rebalanceCandidates.push({
        holding: h,
        excessUsd,
        targetWeightPct: policy.maxSingleAssetPct,
        trancheCount,
        recommendedTrancheUsd: safeTranche,
      });
    }

    // Rule 2: Stablecoin Depeg Check
    if (h.isStablecoin && h.priceUsd > 0) {
      const depegBps = Math.abs(h.priceUsd - 1.0) * 10_000;
      derivedFacts.push({
        receiptId: balancesReceiptId,
        pointer: `$.derived.depeg_bps[${h.symbol}]`,
        label: `${h.symbol} Peg Deviation`,
        value: depegBps,
        unit: "bps",
      });
      if (depegBps > policy.maxStableDepegBps) {
        riskPoints += 30;
        alerts.push({
          id: `depeg-${h.mint.slice(0, 8)}`,
          rule: "STABLECOIN_DEPEG",
          severity: "CRITICAL",
          symbol: h.symbol,
          mint: h.mint,
          headline: `${h.symbol} peg deviation ${depegBps.toFixed(1)} bps ($${h.priceUsd.toFixed(4)})`,
          detail: `Exceeds ${policy.maxStableDepegBps} bps tolerance on $${Math.round(h.valueUsd).toLocaleString()} balance.`,
        });
      }
    }

    // Rule 3: RWA / xStock Basis Drift
    if (h.isRwaXstock && h.rwaBasisBps !== null) {
      derivedFacts.push({
        receiptId: balancesReceiptId,
        pointer: `$.derived.rwa_basis_bps[${h.symbol}]`,
        label: `${h.symbol} xStock Basis`,
        value: h.rwaBasisBps,
        unit: "bps",
      });
      if (Math.abs(h.rwaBasisBps) > policy.maxRwaBasisBps) {
        riskPoints += 12;
        alerts.push({
          id: `rwa-${h.mint.slice(0, 8)}`,
          rule: "RWA_BASIS_DRIFT",
          severity: "WARN",
          symbol: h.symbol,
          mint: h.mint,
          headline: `${h.symbol} Solana DEX basis at ${h.rwaBasisBps >= 0 ? "+" : ""}${h.rwaBasisBps.toFixed(1)} bps`,
          detail: `Tokenized equity trading off CoinGecko composite ($${h.rwaCompositePriceUsd?.toFixed(2)}). Check NYSE market hours before executing.`,
        });
      }
    }

    // Rule 4: Exit Liquidity Coverage (non-stable)
    if (!h.isStablecoin && h.topPoolReserveUsd > 0) {
      const exitRatioPct = (h.valueUsd / h.topPoolReserveUsd) * 100;
      derivedFacts.push({
        receiptId: liquidityReceiptId || balancesReceiptId,
        pointer: `$.derived.exit_liq_pct[${h.symbol}]`,
        label: `${h.symbol} Value / DEX Pool Depth`,
        value: exitRatioPct,
        unit: "pct",
      });
      if (exitRatioPct > policy.maxExitToLiquidityPct) {
        riskPoints += exitRatioPct > 50 ? 22 : 12;
        alerts.push({
          id: `liq-${h.mint.slice(0, 8)}`,
          rule: "EXIT_LIQUIDITY_TRAP",
          severity: exitRatioPct > 50 ? "CRITICAL" : "WARN",
          symbol: h.symbol,
          mint: h.mint,
          headline: `${h.symbol} position is ${exitRatioPct.toFixed(1)}% of Solana DEX liquidity`,
          detail: `Position $${Math.round(h.valueUsd).toLocaleString()} vs. DEX reserve $${Math.round(h.topPoolReserveUsd).toLocaleString()} — full market exit would suffer severe AMM impact.`,
        });
      }
    }

    // Rule 5: SPL Security & Concentration Gate (skip mint/freeze on regulated xStocks & major stables)
    if (!h.isStablecoin && !h.isRwaXstock) {
      if (h.mintAuthority === "yes" || h.freezeAuthority === "yes") {
        riskPoints += 20;
        alerts.push({
          id: `auth-${h.mint.slice(0, 8)}`,
          rule: "SPL_SECURITY_RISK",
          severity: "CRITICAL",
          symbol: h.symbol,
          mint: h.mint,
          headline: `${h.symbol} has active SPL authority (mint=${h.mintAuthority}, freeze=${h.freezeAuthority})`,
          detail: `Non-RWA treasury holding carries centralized mint/freeze control.`,
        });
      }
      if (h.top10ExLpPct !== null && h.top10ExLpPct > policy.maxTop10ExLpPct) {
        riskPoints += 10;
        alerts.push({
          id: `hold-${h.mint.slice(0, 8)}`,
          rule: "SPL_SECURITY_RISK",
          severity: "WARN",
          symbol: h.symbol,
          mint: h.mint,
          headline: `${h.symbol} top-10 non-LP holders control ${h.top10ExLpPct.toFixed(1)}%`,
          detail: `Exceeds ${policy.maxTop10ExLpPct}% cap for SPL treasury assets.`,
        });
      }
    }
  }

  // Rule 6: Breaking CoinGecko News & AI Insights matched to holdings
  for (const cat of catalysts.slice(0, 3)) {
    alerts.push({
      id: `news-${cat.title.slice(0, 12).replace(/\W+/g, "")}`,
      rule: "CATALYST_ALERT",
      severity: "INFO",
      symbol: cat.matchedCoinIds.join(", ").toUpperCase(),
      headline: `[${cat.source}] ${cat.title}`,
      detail: cat.description || `Matched held asset coin_id (${cat.matchedCoinIds.join(", ")}) posted ${cat.postedAt}.`,
    });
  }

  const hasCritical = alerts.some((a) => a.severity === "CRITICAL");
  const hasWarn = alerts.some((a) => a.severity === "WARN");
  const overallStatus: PolicyEvaluationResult["overallStatus"] = hasCritical
    ? "ACTION_REQUIRED"
    : hasWarn
      ? "ATTENTION"
      : "COMPLIANT";

  return {
    overallStatus,
    riskScore: Math.min(100, riskPoints),
    alerts,
    rebalanceCandidates,
    derivedFacts,
  };
}
