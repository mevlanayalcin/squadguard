import crypto from "node:crypto";
import type { ReceiptLedger } from "../coingecko/client";
import { USDC_MINT } from "./vaults";

const DEFAULT_JUP = "https://lite-api.jup.ag/swap/v1";

export interface SwapPriceCheckResult {
  inputMint: string;
  inputSymbol: string;
  outputMint: string;
  outputSymbol: string;
  sellUsd: number;
  sellAmountUi: number;
  expectedUsdcOut: number;
  jupiterImpliedPriceUsd: number;
  coingeckoMarketPriceUsd: number;
  deviationBps: number;
  priceImpactPct: number;
  routeLabels: string[];
  guardStatus: "SAFE_TO_PROPOSE" | "ELEVATED_SLIPPAGE" | "BLOCKED_BAD_QUOTE";
  receiptId: string;
}

/**
 * Solana Agent Kit / MCP compatible price-check guard:
 * Compares live Jupiter Swap v1 sell quote (Asset -> USDC) directly against CoinGecko market price
 * before an autonomous agent is allowed to draft a Squads rebalance proposal.
 */
export async function checkRebalanceSwapPrice(params: {
  inputMint: string;
  inputSymbol: string;
  inputDecimals: number;
  sellUsd: number;
  coingeckoMarketPriceUsd: number;
  maxDeviationBps: number;
  ledger: ReceiptLedger;
}): Promise<SwapPriceCheckResult | null> {
  if (params.inputMint === USDC_MINT || params.coingeckoMarketPriceUsd <= 0 || params.sellUsd < 50) {
    return null;
  }
  const base = process.env.JUPITER_API_BASE?.trim() || DEFAULT_JUP;
  // Cap live quote test size to $50k equivalent so single-tranche execution is realistic
  const trancheUsd = Math.min(params.sellUsd, 50_000);
  const sellAmountUi = trancheUsd / params.coingeckoMarketPriceUsd;
  const atomicIn = Math.max(1, Math.floor(sellAmountUi * 10 ** params.inputDecimals));

  const qs = new URLSearchParams({
    inputMint: params.inputMint,
    outputMint: USDC_MINT,
    amount: String(atomicIn),
    slippageBps: "100",
  }).toString();

  const started = Date.now();
  try {
    const res = await fetch(`${base}/quote?${qs}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const rawText = await res.text();
    const sha256 = crypto.createHash("sha256").update(rawText).digest("hex").slice(0, 16);
    const receiptId = params.ledger.record({
      prefix: "JUP",
      provider: "jupiter",
      toolName: `jupiter_price_check(${params.inputSymbol}->USDC)`,
      endpoint: "/swap/v1/quote",
      params: `${params.inputSymbol}->USDC ($${Math.round(trancheUsd)})`,
      status: res.status,
      latencyMs: Date.now() - started,
      cacheHit: false,
      timestamp: new Date().toISOString(),
      payloadSha256: sha256,
      docsUrl: "https://dev.jup.ag/docs/swap-api/get-quote",
    });

    if (!res.ok) return null;
    const raw = JSON.parse(rawText) as {
      outAmount?: string;
      priceImpactPct?: string;
      routePlan?: Array<{ swapInfo?: { label?: string } }>;
    };
    const outUsdc = Number(raw.outAmount ?? 0) / 1e6;
    if (!Number.isFinite(outUsdc) || outUsdc <= 0) return null;

    const jupiterImpliedPriceUsd = outUsdc / sellAmountUi;
    // For selling, receiving LESS than CoinGecko market price is negative execution -> positive cost bps
    const deviationBps =
      ((params.coingeckoMarketPriceUsd - jupiterImpliedPriceUsd) / params.coingeckoMarketPriceUsd) * 10_000;
    const priceImpactPct = Number(raw.priceImpactPct ?? 0) * 100;
    const routeLabels = Array.from(
      new Set((raw.routePlan ?? []).map((r) => r.swapInfo?.label).filter((x): x is string => Boolean(x)))
    );

    params.ledger.addFact(receiptId, "$.outAmount_usdc", `${params.inputSymbol} Jupiter Quote Out`, outUsdc, "usd");
    params.ledger.addFact(receiptId, "$.implied_price_usd", `${params.inputSymbol} Jupiter Price`, jupiterImpliedPriceUsd, "price");
    params.ledger.addFact(receiptId, "$.deviation_bps", `${params.inputSymbol} Jup-vs-CG Deviation`, deviationBps, "bps");

    const guardStatus: SwapPriceCheckResult["guardStatus"] =
      Math.abs(deviationBps) > params.maxDeviationBps
        ? "BLOCKED_BAD_QUOTE"
        : Math.abs(deviationBps) > params.maxDeviationBps * 0.5
          ? "ELEVATED_SLIPPAGE"
          : "SAFE_TO_PROPOSE";

    return {
      inputMint: params.inputMint,
      inputSymbol: params.inputSymbol,
      outputMint: USDC_MINT,
      outputSymbol: "USDC",
      sellUsd: trancheUsd,
      sellAmountUi,
      expectedUsdcOut: outUsdc,
      jupiterImpliedPriceUsd,
      coingeckoMarketPriceUsd: params.coingeckoMarketPriceUsd,
      deviationBps,
      priceImpactPct,
      routeLabels,
      guardStatus,
      receiptId,
    };
  } catch {
    return null;
  }
}
