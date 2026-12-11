import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ReceiptLedger, type ToolCallReceipt } from "../coingecko/client";
import {
  fetchHoldingCatalysts,
  fetchTokenPoolDepths,
  fetchTokenSecurity,
  fetchVaultBalances,
  fetchXStocksIndex,
  isStablecoinSymbol,
  type NewsCatalyst,
  type VaultHolding,
} from "../coingecko/queries";
import { checkRebalanceSwapPrice } from "../solana/jupiter";
import {
  computeEvidenceRootHash,
  deriveSquadsV4VaultPda,
  SQUADS_V4_PROGRAM_ID,
  type SquadsProposalDraft,
} from "../solana/squads";
import { USDC_MINT } from "../solana/vaults";
import {
  DEFAULT_TREASURY_POLICY,
  evaluateTreasuryPolicy,
  type PolicyAlert,
  type TreasuryPolicy,
} from "./policy";
import { verifyGroundedClaims, type GroundingVerificationReport } from "./verifier";
import { runAdversarialRiskCommittee, type RiskCommitteeDecision } from "./committee";

export interface AgentStepTrace {
  step: number;
  phase: "OBSERVE" | "ENRICH" | "EVALUATE" | "PRICE_GUARD" | "SYNTHESIZE" | "VERIFY";
  title: string;
  detail: string;
  receiptIds: string[];
  durationMs: number;
}

export interface AutonomousRunReport {
  runId: string;
  trigger: "MANUAL" | "DAEMON_CRON" | "MCP_TOOL";
  timestamp: string;
  vaultAddress: string;
  derivedSquadsVaultPda: string;
  totalValueUsd: number;
  totalHoldingsCount: number;
  overallStatus: "COMPLIANT" | "ATTENTION" | "ACTION_REQUIRED";
  riskScore: number;
  policy: TreasuryPolicy;
  holdings: VaultHolding[];
  alerts: PolicyAlert[];
  catalysts: NewsCatalyst[];
  proposal: SquadsProposalDraft;
  briefMarkdown: string;
  verification: GroundingVerificationReport;
  committee?: RiskCommitteeDecision;
  steps: AgentStepTrace[];
  receipts: ToolCallReceipt[];
  watchedPoolAddresses: string[];
}

const RUNS_FILE = path.join(process.cwd(), "data", "agent-runs.json");
const COUNTER_FILE = path.join(process.cwd(), "data", "run-counter.json");

export function loadRunHistory(limit = 100): Array<{
  runId: string;
  trigger: string;
  timestamp: string;
  vaultAddress: string;
  totalValueUsd: number;
  overallStatus: string;
  riskScore: number;
  alertCount: number;
  groundedScorePct: number;
  proposalAction: string;
}> {
  try {
    if (!fs.existsSync(RUNS_FILE)) return [];
    const list = JSON.parse(fs.readFileSync(RUNS_FILE, "utf8"));
    return Array.isArray(list) ? list.slice(0, limit) : [];
  } catch {
    return [];
  }
}

export function loadLifetimeRunCount(): number {
  const retained = loadRunHistory(5000).length;
  try {
    if (!fs.existsSync(COUNTER_FILE)) return retained;
    const data = JSON.parse(fs.readFileSync(COUNTER_FILE, "utf8")) as { totalRuns?: number };
    return Math.max(retained, Number(data?.totalRuns ?? 0) || 0);
  } catch {
    return retained;
  }
}

function atomicWriteJson(filePath: string, payload: unknown) {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

function appendRunSummary(report: AutonomousRunReport) {
  try {
    fs.mkdirSync(path.dirname(RUNS_FILE), { recursive: true });
    let existing: ReturnType<typeof loadRunHistory> = [];
    if (fs.existsSync(RUNS_FILE)) {
      const raw = fs.readFileSync(RUNS_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) existing = parsed;
    }
    existing.unshift({
      runId: report.runId,
      trigger: report.trigger,
      timestamp: report.timestamp,
      vaultAddress: report.vaultAddress,
      totalValueUsd: report.totalValueUsd,
      overallStatus: report.overallStatus,
      riskScore: report.riskScore,
      alertCount: report.alerts.length,
      groundedScorePct: report.verification.groundedScorePct,
      proposalAction: report.proposal.actionType,
    });
    const nextTotal = Math.max(loadLifetimeRunCount() + 1, existing.length);
    atomicWriteJson(RUNS_FILE, existing.slice(0, 500));
    atomicWriteJson(COUNTER_FILE, { totalRuns: nextTotal, updatedAtUtc: new Date().toISOString() });
  } catch {
    // Non-fatal in read-only runtimes; never wipe history on transient parse error
  }
}

export async function runAutonomousTreasuryAudit(params: {
  vaultAddress: string;
  policy?: Partial<TreasuryPolicy>;
  trigger?: AutonomousRunReport["trigger"];
}): Promise<AutonomousRunReport> {
  const policy: TreasuryPolicy = { ...DEFAULT_TREASURY_POLICY, ...(params.policy ?? {}) };
  const trigger = params.trigger ?? "MANUAL";
  const ledger = new ReceiptLedger();
  const steps: AgentStepTrace[] = [];

  // STEP 1: OBSERVE VAULT BALANCES ON SOLANA
  let t = Date.now();
  const [balRes, xstocksIdx] = await Promise.all([
    fetchVaultBalances(params.vaultAddress, ledger),
    fetchXStocksIndex(ledger),
  ]);
  steps.push({
    step: 1,
    phase: "OBSERVE",
    title: "Fetch Solana Vault Balances & RWA Index",
    detail: `Observed ${balRes.rawBalances.length} priced positions totaling $${Math.round(balRes.totalValueUsd).toLocaleString()} NAV across Solana.`,
    receiptIds: [balRes.receiptId],
    durationMs: Date.now() - t,
  });

  // STEP 2: ENRICH POOL DEPTHS, SECURITY & NEWS CATALYSTS
  t = Date.now();
  const mints = balRes.rawBalances.map((b) => b.address);
  const coinIds = balRes.rawBalances.map((b) => b.coingecko_coin_id).filter((x): x is string => Boolean(x));

  const [depthRes, catalysts] = await Promise.all([
    fetchTokenPoolDepths(mints, ledger),
    fetchHoldingCatalysts(coinIds, ledger),
  ]);

  // Run deep SPL security audit on top 4 non-stable, non-wrapped-SOL holdings
  const secTargets = balRes.rawBalances
    .filter((b) => !isStablecoinSymbol(b.symbol) && b.address !== "So11111111111111111111111111111111111111112")
    .slice(0, 4);
  const secMap = new Map<string, Awaited<ReturnType<typeof fetchTokenSecurity>>>();
  await Promise.all(
    secTargets.map(async (b) => {
      const sec = await fetchTokenSecurity(b.address, b.symbol, ledger);
      secMap.set(b.address, sec);
    })
  );

  const holdings: VaultHolding[] = balRes.rawBalances.map((b) => {
    const valueUsd = Number(b.value_usd ?? 0) || 0;
    const priceUsd = Number(b.price_usd ?? 0) || 0;
    const weightPct = balRes.totalValueUsd > 0 ? (valueUsd / balRes.totalValueUsd) * 100 : 0;
    const depth = depthRes.byMint.get(b.address);
    const sec = secMap.get(b.address);
    const xstockCoinId = xstocksIdx.mintToCoinId.get(b.address);
    const isRwaXstock = Boolean(xstockCoinId) || /xstock/i.test(b.name);
    const rwaCompositePriceUsd = xstockCoinId
      ? (xstocksIdx.compositePriceByCoinId.get(xstockCoinId) ?? null)
      : null;
    const rwaBasisBps =
      rwaCompositePriceUsd && rwaCompositePriceUsd > 0 && priceUsd > 0
        ? ((priceUsd - rwaCompositePriceUsd) / rwaCompositePriceUsd) * 10_000
        : null;

    return {
      mint: b.address,
      symbol: b.symbol,
      name: b.name,
      decimals: b.decimals ?? 6,
      coinId: b.coingecko_coin_id,
      balanceUi: Number(b.balance ?? 0) || 0,
      priceUsd,
      valueUsd,
      change24hPct: Number(b.price_24h_change_percentage ?? 0) || 0,
      weightPct,
      isStablecoin: isStablecoinSymbol(b.symbol),
      isRwaXstock,
      topPoolAddress: depth?.topPoolAddress ?? null,
      topPoolReserveUsd: depth?.reserveUsd ?? 0,
      gtScore: sec?.gtScore ?? null,
      mintAuthority: sec?.mintAuthority ?? "unknown",
      freezeAuthority: sec?.freezeAuthority ?? "unknown",
      top10ExLpPct: sec?.top10ExLpPct ?? null,
      rwaCompositePriceUsd,
      rwaBasisBps,
    };
  });

  steps.push({
    step: 2,
    phase: "ENRICH",
    title: "Enrich DEX Depth, SPL Security & News Catalysts",
    detail: `Audited DEX reserves for ${mints.length} mints, security authorities/holders for ${secTargets.length} core assets, and matched ${catalysts.length} CoinGecko News/Insights items.`,
    receiptIds: ledger.receipts.slice(1).map((r) => r.receiptId),
    durationMs: Date.now() - t,
  });

  // STEP 3: EVALUATE 6 TREASURY POLICIES
  t = Date.now();
  const evalRes = evaluateTreasuryPolicy({
    totalValueUsd: balRes.totalValueUsd,
    holdings,
    catalysts,
    policy,
    balancesReceiptId: balRes.receiptId,
    liquidityReceiptId: depthRes.receiptId,
  });
  steps.push({
    step: 3,
    phase: "EVALUATE",
    title: "Run 6 Autonomous Treasury Risk Policies",
    detail: `Verdict: ${evalRes.overallStatus} (Risk ${evalRes.riskScore}/100) · ${evalRes.alerts.length} alerts · ${evalRes.rebalanceCandidates.length} rebalance candidate(s).`,
    receiptIds: [balRes.receiptId, depthRes.receiptId].filter(Boolean),
    durationMs: Date.now() - t,
  });

  // STEP 4: JUPITER SWAP v1 PRICE-CHECK GUARD FOR REBALANCE CANDIDATES (OR TOP NON-STABLE HOLDING)
  t = Date.now();
  const tranches: SquadsProposalDraft["tranches"] = [];
  const jupReceiptIds: string[] = [];
  for (const cand of evalRes.rebalanceCandidates.slice(0, 2)) {
    const guard = await checkRebalanceSwapPrice({
      inputMint: cand.holding.mint,
      inputSymbol: cand.holding.symbol,
      inputDecimals: cand.holding.decimals,
      sellUsd: cand.recommendedTrancheUsd,
      coingeckoMarketPriceUsd: cand.holding.priceUsd,
      maxDeviationBps: policy.maxJupiterDeviationBps,
      ledger,
    });
    if (guard?.receiptId) jupReceiptIds.push(guard.receiptId);
    tranches.push({
      fromMint: cand.holding.mint,
      fromSymbol: cand.holding.symbol,
      toMint: USDC_MINT,
      toSymbol: "USDC",
      totalExcessUsd: cand.excessUsd,
      recommendedTrancheUsd: cand.recommendedTrancheUsd,
      trancheCount: cand.trancheCount,
      maxSlippageBps: Math.min(100, policy.maxJupiterDeviationBps),
      jupiterGuard: guard,
    });
  }

  // If compliant, still run 1 live Jupiter quote check on largest non-stable holding to verify exit route readiness
  if (tranches.length === 0) {
    const largestNonStable = holdings.find((h) => !h.isStablecoin);
    if (largestNonStable) {
      const probeGuard = await checkRebalanceSwapPrice({
        inputMint: largestNonStable.mint,
        inputSymbol: largestNonStable.symbol,
        inputDecimals: largestNonStable.decimals,
        sellUsd: Math.min(10_000, largestNonStable.valueUsd * 0.1),
        coingeckoMarketPriceUsd: largestNonStable.priceUsd,
        maxDeviationBps: policy.maxJupiterDeviationBps,
        ledger,
      });
      if (probeGuard?.receiptId) jupReceiptIds.push(probeGuard.receiptId);
    }
  }

  steps.push({
    step: 4,
    phase: "PRICE_GUARD",
    title: "Verify Jupiter Swap v1 Quotes vs. CoinGecko Market",
    detail:
      tranches.length > 0
        ? `Price-checked ${tranches.length} rebalance tranche(s) against Jupiter Swap v1 before drafting Squads v4 proposal.`
        : `Verified live exit liquidity quote on largest non-stable holding; no rebalance required.`,
    receiptIds: jupReceiptIds,
    durationMs: Date.now() - t,
  });

  // STEP 5: DRAFT SQUADS V4 PROPOSAL & SYNTHESIZE STRICTLY GROUNDED BRIEF
  t = Date.now();
  const derivedSquadsVaultPda = deriveSquadsV4VaultPda(params.vaultAddress, 0);
  const evidenceRootSha256 = computeEvidenceRootHash(ledger.receipts.map((r) => r.payloadSha256));
  const proposalId = `SG-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  const actionType: SquadsProposalDraft["actionType"] =
    tranches.length > 0
      ? "REBALANCE_SWAP"
      : evalRes.alerts.some((a) => a.rule === "STABLECOIN_DEPEG")
        ? "DEPEG_ALERT_HOLD"
        : "HOLD_COMPLIANT";

  const top3 = holdings.slice(0, 3);
  const lines: string[] = [];
  lines.push(
    `**Treasury Snapshot [${balRes.receiptId}]:** Solana vault holds **$${Math.round(balRes.totalValueUsd).toLocaleString()}** across verified positions. Top allocations: ${top3
      .map((h) => `${h.symbol} **$${Math.round(h.valueUsd).toLocaleString()}** (**${h.weightPct.toFixed(1)}%**)`)
      .join(", ")}.`
  );

  if (tranches.length > 0) {
    const tr = tranches[0];
    const jupLine = tr.jupiterGuard
      ? `Live Jupiter Swap v1 price check [${tr.jupiterGuard.receiptId}] quotes **$${Math.round(tr.jupiterGuard.expectedUsdcOut).toLocaleString()}** USDC for the **$${Math.round(tr.jupiterGuard.sellUsd).toLocaleString()}** tranche (**${tr.jupiterGuard.deviationBps >= 0 ? "+" : ""}${tr.jupiterGuard.deviationBps.toFixed(1)} bps** vs. CoinGecko reference, guard: **${tr.jupiterGuard.guardStatus}**).`
      : `Jupiter quote unavailable for direct swap; manual OTC/TWAP review required.`;
    lines.push(
      `**Policy Breach & Squads v4 Rebalance Draft [${balRes.receiptId}]:** ${tr.fromSymbol} exceeds the **${policy.maxSingleAssetPct}%** single-asset policy cap by **$${Math.round(tr.totalExcessUsd).toLocaleString()}**. SquadGuard drafted proposal \`${proposalId}\` trimming ${tr.fromSymbol} to USDC in **${tr.trancheCount}** TWAP tranche(s) of **$${Math.round(tr.recommendedTrancheUsd).toLocaleString()}** each. ${jupLine}`
    );
  } else {
    lines.push(
      `**Policy Verdict [${balRes.receiptId}]:** No single non-stable holding breaches the **${policy.maxSingleAssetPct}%** concentration threshold. Recommended action: **HOLD** and keep WebSocket liquidity watchdog armed.`
    );
  }

  const exitAlerts = evalRes.alerts.filter((a) => a.rule === "EXIT_LIQUIDITY_TRAP");
  if (exitAlerts.length > 0) {
    lines.push(
      `**Exit Liquidity Warning [${depthRes.receiptId}]:** ${exitAlerts
        .slice(0, 2)
        .map((a) => a.headline)
        .join("; ")}.`
    );
  }

  if (catalysts.length > 0) {
    lines.push(
      `**Matched CoinGecko News & AI Insights:** ${catalysts
        .slice(0, 2)
        .map((c) => `"${c.title}" (${c.source})`)
        .join(" · ")}.`
    );
  }

  const briefMarkdown = lines.join("\n\n");

  const proposal: SquadsProposalDraft = {
    proposalId,
    squadsProgramId: SQUADS_V4_PROGRAM_ID.toBase58(),
    multisigOrVaultAddress: params.vaultAddress,
    derivedSquadsVaultPda,
    createdAt: new Date().toISOString(),
    actionType,
    title:
      tranches.length > 0
        ? `Trim ${tranches[0].fromSymbol} Excess ($${Math.round(tranches[0].recommendedTrancheUsd).toLocaleString()} Tranche → USDC)`
        : `Treasury Policy Check Passed — Hold Current Allocation`,
    rationale: briefMarkdown,
    evidenceRootSha256,
    tranches,
    squadsCliHint:
      tranches.length > 0
        ? `squads-v4 propose --multisig ${params.vaultAddress} --vault-pda ${derivedSquadsVaultPda} --swap ${tranches[0].fromSymbol}:USDC --amount-usd ${Math.round(tranches[0].recommendedTrancheUsd)} --max-slippage-bps ${tranches[0].maxSlippageBps} --evidence-sha ${evidenceRootSha256}`
        : `# Compliant — no rebalance transaction required (evidence SHA-256: ${evidenceRootSha256})`,
  };

  steps.push({
    step: 5,
    phase: "SYNTHESIZE",
    title: "Synthesize Grounded Brief & Squads v4 Proposal",
    detail: `Drafted ${actionType} proposal ${proposalId} bound to SHA-256 evidence root ${evidenceRootSha256}.`,
    receiptIds: ledger.receipts.map((r) => r.receiptId),
    durationMs: Date.now() - t,
  });

  // STEP 6: CRYPTOGRAPHIC CLAIM VERIFICATION (ZERO-HALLUCINATION CHECK)
  t = Date.now();
  const verification = verifyGroundedClaims(briefMarkdown, ledger.facts, evalRes.derivedFacts);
  const proposalSlippageCap = Math.min(100, policy.maxJupiterDeviationBps);
  evalRes.derivedFacts.push({
    receiptId: balRes.receiptId,
    pointer: "$.proposal.maxSlippageBps",
    label: "Proposal Max Slippage Cap",
    value: proposalSlippageCap,
    unit: "bps",
  });
  const committee = runAdversarialRiskCommittee({
    overallStatus: evalRes.overallStatus,
    totalValueUsd: balRes.totalValueUsd,
    holdings,
    alerts: evalRes.alerts,
    proposal,
    facts: ledger.facts,
    derivedFacts: evalRes.derivedFacts,
    primaryReceiptId: balRes.receiptId,
    depthReceiptId: depthRes.receiptId,
  });
  steps.push({
    step: 6,
    phase: "VERIFY",
    title: "Cryptographic Zero-Hallucination Claim Verification",
    detail: `Verified ${verification.verifiedExactCount + verification.verifiedDerivedCount}/${verification.totalNumericClaims} numeric claims (${verification.groundedScorePct.toFixed(0)}% grounded · ${verification.ungroundedCount} invented numbers).`,
    receiptIds: ledger.receipts.map((r) => r.receiptId),
    durationMs: Date.now() - t,
  });

  const watchedPoolAddresses = holdings
    .map((h) => h.topPoolAddress)
    .filter((x): x is string => Boolean(x))
    .slice(0, 4);

  const report: AutonomousRunReport = {
    runId: proposalId,
    trigger,
    timestamp: new Date().toISOString(),
    vaultAddress: params.vaultAddress,
    derivedSquadsVaultPda,
    totalValueUsd: balRes.totalValueUsd,
    totalHoldingsCount: balRes.totalHoldings,
    overallStatus: evalRes.overallStatus,
    riskScore: evalRes.riskScore,
    policy,
    holdings,
    alerts: evalRes.alerts,
    catalysts,
    proposal,
    briefMarkdown,
    verification,
    committee,
    steps,
    receipts: ledger.receipts,
    watchedPoolAddresses,
  };

  appendRunSummary(report);
  return report;
}
