import { cgFetchWithReceipt, type ReceiptLedger } from "./client";

export interface VaultHolding {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  coinId: string | null;
  balanceUi: number;
  priceUsd: number;
  valueUsd: number;
  change24hPct: number;
  weightPct: number;
  isStablecoin: boolean;
  isRwaXstock: boolean;
  topPoolAddress: string | null;
  topPoolReserveUsd: number;
  gtScore: number | null;
  mintAuthority: "yes" | "no" | "unknown";
  freezeAuthority: "yes" | "no" | "unknown";
  top10ExLpPct: number | null;
  rwaCompositePriceUsd: number | null;
  rwaBasisBps: number | null;
}

export interface NewsCatalyst {
  title: string;
  source: string;
  url?: string;
  postedAt: string;
  kind: "news" | "insight";
  matchedCoinIds: string[];
  description?: string;
}

const STABLE_SYMBOLS = new Set(["USDC", "USDT", "PYUSD", "USDS", "USD1", "DAI", "FDUSD", "EURC", "USDG"]);

export async function fetchKeyCredits(ledger?: ReceiptLedger) {
  const { data } = await cgFetchWithReceipt<{
    rate_limit_request_per_minute: number;
    monthly_call_credit: number;
    current_remaining_monthly_calls: number;
  }>({ toolName: "check_coingecko_quota", path: "/key", ttlMs: 30_000, ledger });
  return data;
}

export async function fetchVaultBalances(vaultAddress: string, ledger: ReceiptLedger) {
  const { data, receiptId } = await cgFetchWithReceipt<{
    data?: {
      attributes?: {
        total_value_usd?: string;
        total_holdings?: number;
        balances?: Array<{
          network: string;
          address: string;
          name: string;
          symbol: string;
          decimals: number;
          coingecko_coin_id: string | null;
          balance: string;
          price_usd: string | null;
          value_usd: string | null;
          price_24h_change_percentage?: string | null;
        }>;
      };
    };
  }>({
    toolName: "get_solana_vault_balances",
    path: `/onchain/wallets/${vaultAddress}/balances`,
    query: { networks: "solana", per_page: 25, value_usd_min: 100 },
    ttlMs: 25_000,
    ledger,
  });

  const attrs = data?.data?.attributes;
  const totalValueUsd = Number(attrs?.total_value_usd ?? 0) || 0;
  ledger.addFact(receiptId, "$.data.attributes.total_value_usd", "Treasury Total NAV", totalValueUsd, "usd");
  ledger.addFact(receiptId, "$.data.attributes.total_holdings", "Total Holdings Count", Number(attrs?.total_holdings ?? 0), "count");

  const rawBalances = (attrs?.balances ?? [])
    .filter((b) => Number(b.value_usd ?? 0) >= 100 && Number(b.price_usd ?? 0) > 0)
    .slice(0, 12);

  for (let i = 0; i < rawBalances.length; i++) {
    const b = rawBalances[i];
    const v = Number(b.value_usd ?? 0);
    const p = Number(b.price_usd ?? 0);
    ledger.addFact(receiptId, `$.data.attributes.balances[${i}].value_usd`, `${b.symbol} Value`, v, "usd");
    ledger.addFact(receiptId, `$.data.attributes.balances[${i}].price_usd`, `${b.symbol} Price`, p, "price");
  }

  return { totalValueUsd, totalHoldings: Number(attrs?.total_holdings ?? rawBalances.length), rawBalances, receiptId };
}

export async function fetchTokenPoolDepths(mints: string[], ledger: ReceiptLedger) {
  const unique = Array.from(new Set(mints)).slice(0, 20);
  if (unique.length === 0) return { byMint: new Map<string, { topPoolAddress: string | null; reserveUsd: number }>(), receiptId: "" };

  const { data, receiptId } = await cgFetchWithReceipt<{
    data?: Array<{
      attributes: {
        address: string;
        symbol: string;
        total_reserve_in_usd?: string | null;
      };
      relationships?: { top_pools?: { data?: Array<{ id: string }> } };
    }>;
    included?: Array<{
      id: string;
      attributes?: { address?: string; reserve_in_usd?: string | null };
    }>;
  }>({
    toolName: "batch_solana_token_liquidity",
    path: `/onchain/networks/solana/tokens/multi/${unique.join(",")}`,
    query: { include: "top_pools" },
    ttlMs: 35_000,
    ledger,
  });

  const poolsById = new Map<string, { address: string; reserveUsd: number }>();
  for (const inc of data.included ?? []) {
    if (inc.attributes?.address) {
      poolsById.set(inc.id, {
        address: inc.attributes.address,
        reserveUsd: Number(inc.attributes.reserve_in_usd ?? 0) || 0,
      });
    }
  }

  const byMint = new Map<string, { topPoolAddress: string | null; reserveUsd: number }>();
  (data.data ?? []).forEach((t, idx) => {
    const pid = t.relationships?.top_pools?.data?.[0]?.id;
    const pool = pid ? poolsById.get(pid) : undefined;
    const totalRes = Number(t.attributes.total_reserve_in_usd ?? 0) || pool?.reserveUsd || 0;
    byMint.set(t.attributes.address, {
      topPoolAddress: pool?.address ?? null,
      reserveUsd: totalRes,
    });
    ledger.addFact(receiptId, `$.data[${idx}].attributes.total_reserve_in_usd`, `${t.attributes.symbol} DEX Liquidity`, totalRes, "usd");
  });

  return { byMint, receiptId };
}

export async function fetchTokenSecurity(mint: string, symbol: string, ledger: ReceiptLedger) {
  const [infoRes, holdersRes] = await Promise.allSettled([
    cgFetchWithReceipt<{
      data?: {
        attributes?: {
          gt_score?: number | null;
          mint_authority?: "yes" | "no" | "unknown";
          freeze_authority?: "yes" | "no" | "unknown";
          holders?: { distribution_percentage?: { top_10?: string } };
        };
      };
    }>({
      toolName: `audit_token_security(${symbol})`,
      path: `/onchain/networks/solana/tokens/${mint}/info`,
      ttlMs: 90_000,
      ledger,
    }),
    cgFetchWithReceipt<{
      data?: {
        attributes?: {
          holders?: Array<{ address: string; label: string | null; percentage: string }>;
        };
      };
    }>({
      toolName: `check_top_holders(${symbol})`,
      path: `/onchain/networks/solana/tokens/${mint}/top_holders`,
      query: { holders: 15 },
      ttlMs: 90_000,
      ledger,
    }),
  ]);

  const infoAttrs = infoRes.status === "fulfilled" ? infoRes.value.data?.data?.attributes : null;
  const infoReceipt = infoRes.status === "fulfilled" ? infoRes.value.receiptId : "";
  if (infoAttrs?.gt_score !== undefined && infoAttrs?.gt_score !== null && infoReceipt) {
    ledger.addFact(infoReceipt, "$.data.attributes.gt_score", `${symbol} GT Score`, Number(infoAttrs.gt_score), "count");
  }

  let top10ExLpPct: number | null = null;
  if (holdersRes.status === "fulfilled") {
    const rawHolders = holdersRes.value.data?.data?.attributes?.holders ?? [];
    const nonLp = rawHolders.filter((h) => !(h.label && /pool|raydium|orca|meteora|vault|lp/i.test(h.label)));
    if (nonLp.length > 0) {
      top10ExLpPct = nonLp.slice(0, 10).reduce((s, h) => s + (Number(h.percentage) || 0), 0);
      ledger.addFact(holdersRes.value.receiptId, "$.data.attributes.holders[non_lp_top10]", `${symbol} Top-10 Non-LP %`, top10ExLpPct, "pct");
    }
  }

  return {
    gtScore: infoAttrs?.gt_score ?? null,
    mintAuthority: infoAttrs?.mint_authority ?? "unknown",
    freezeAuthority: infoAttrs?.freeze_authority ?? "unknown",
    top10ExLpPct,
  };
}

export async function fetchXStocksIndex(ledger: ReceiptLedger) {
  const [issuerRes, marketsRes] = await Promise.allSettled([
    cgFetchWithReceipt<{
      tokens?: Array<{ id: string; platforms?: Record<string, string> }>;
    }>({
      toolName: "index_solana_xstocks",
      path: "/rwas/issuers/xstocks-ecosystem",
      ttlMs: 300_000,
      ledger,
    }),
    cgFetchWithReceipt<Array<{ id: string; current_price: number }>>({
      toolName: "get_xstocks_reference_prices",
      path: "/coins/markets",
      query: { vs_currency: "usd", category: "xstocks-ecosystem", order: "volume_desc", per_page: 50 },
      ttlMs: 60_000,
      ledger,
    }),
  ]);

  const mintToCoinId = new Map<string, string>();
  if (issuerRes.status === "fulfilled") {
    for (const t of issuerRes.value.data.tokens ?? []) {
      if (t.platforms?.solana) mintToCoinId.set(t.platforms.solana, t.id);
    }
  }
  const compositePriceByCoinId = new Map<string, number>();
  if (marketsRes.status === "fulfilled") {
    for (const m of marketsRes.value.data ?? []) {
      compositePriceByCoinId.set(m.id, m.current_price);
    }
  }
  return { mintToCoinId, compositePriceByCoinId };
}

export async function fetchHoldingCatalysts(coinIds: string[], ledger: ReceiptLedger): Promise<NewsCatalyst[]> {
  const idSet = new Set(coinIds.filter(Boolean));
  if (idSet.size === 0) return [];

  const [newsRes, insightsRes] = await Promise.allSettled([
    cgFetchWithReceipt<Array<{ title: string; source_name: string; url: string; posted_at: string; related_coin_ids?: string[] }>>({
      toolName: "scan_coingecko_news",
      path: "/news",
      query: { per_page: 30 },
      ttlMs: 60_000,
      ledger,
    }),
    cgFetchWithReceipt<Array<{ title: string; description: string; posted_at: string; related_coin_ids?: string[] }>>({
      toolName: "scan_coingecko_ai_insights",
      path: "/insights",
      query: { per_page: 20 },
      ttlMs: 60_000,
      ledger,
    }),
  ]);

  const matched: NewsCatalyst[] = [];
  if (insightsRes.status === "fulfilled") {
    for (const ins of insightsRes.value.data ?? []) {
      const hits = (ins.related_coin_ids ?? []).filter((id) => idSet.has(id));
      if (hits.length > 0) {
        matched.push({
          title: ins.title,
          source: "CoinGecko AI Insights",
          postedAt: ins.posted_at,
          kind: "insight",
          matchedCoinIds: hits,
          description: ins.description,
        });
      }
    }
  }
  if (newsRes.status === "fulfilled") {
    for (const n of newsRes.value.data ?? []) {
      const hits = (n.related_coin_ids ?? []).filter((id) => idSet.has(id));
      if (hits.length > 0) {
        matched.push({
          title: n.title,
          source: n.source_name,
          url: n.url,
          postedAt: n.posted_at,
          kind: "news",
          matchedCoinIds: hits,
        });
      }
    }
  }
  return matched.slice(0, 8);
}

export async function scoutNewSolanaPools(ledger: ReceiptLedger) {
  const { data, receiptId } = await cgFetchWithReceipt<{
    data?: Array<{
      id: string;
      attributes: {
        address: string;
        name: string;
        base_token_price_usd: string | null;
        reserve_in_usd: string | null;
        fdv_usd: string | null;
        pool_created_at: string | null;
        volume_usd?: { h1?: string; h24?: string };
        price_change_percentage?: { h1?: string; h24?: string };
        transactions?: { h1?: { buys: number; sells: number }; h24?: { buys: number; sells: number } };
      };
      relationships?: {
        base_token?: { data?: { id: string } };
        dex?: { data?: { id: string } };
      };
    }>;
  }>({
    toolName: "scout_new_solana_pools",
    path: "/onchain/pools/megafilter",
    query: {
      networks: "solana",
      reserve_in_usd_min: 15_000,
      h24_volume_usd_min: 50_000,
      pool_created_hour_max: 72,
      sort: "pool_created_at_desc",
      include: "base_token,dex",
    },
    ttlMs: 45_000,
    ledger,
  });

  const pools = (data.data ?? []).slice(0, 10).map((p, idx) => {
    const a = p.attributes;
    const reserveUsd = Number(a.reserve_in_usd ?? 0) || 0;
    const vol24h = Number(a.volume_usd?.h24 ?? 0) || 0;
    const fdvUsd = Number(a.fdv_usd ?? 0) || 0;
    const ageHours = a.pool_created_at
      ? Math.max(0.1, (Date.now() - new Date(a.pool_created_at).getTime()) / 3_600_000)
      : 24;
    const buys = a.transactions?.h24?.buys ?? 0;
    const sells = a.transactions?.h24?.sells ?? 0;
    const liqToFdvPct = fdvUsd > 0 ? (reserveUsd / fdvUsd) * 100 : 0;

    ledger.addFact(receiptId, `$.data[${idx}].attributes.reserve_in_usd`, `${a.name} Reserve`, reserveUsd, "usd");
    ledger.addFact(receiptId, `$.data[${idx}].attributes.volume_usd.h24`, `${a.name} 24h Vol`, vol24h, "usd");

    const flags: string[] = [];
    if (reserveUsd < 50_000) flags.push("THIN_LIQUIDITY (<$50k)");
    if (liqToFdvPct < 2) flags.push("LOW_LIQ_TO_FDV (<2%)");
    if (sells === 0 && buys > 20) flags.push("ZERO_SELLS_HONEYPOT_RISK");
    if (ageHours < 6) flags.push("ULTRA_NEW (<6h)");

    const riskRating: "SAFE_WATCHLIST" | "CAUTION" | "HIGH_RISK" =
      flags.length >= 2 || flags.includes("ZERO_SELLS_HONEYPOT_RISK")
        ? "HIGH_RISK"
        : flags.length === 1
          ? "CAUTION"
          : "SAFE_WATCHLIST";

    const baseId = p.relationships?.base_token?.data?.id ?? "";
    return {
      poolAddress: a.address,
      poolName: a.name,
      dex: p.relationships?.dex?.data?.id ?? "solana",
      baseMint: baseId.startsWith("solana_") ? baseId.slice("solana_".length) : "",
      priceUsd: Number(a.base_token_price_usd ?? 0) || 0,
      reserveUsd,
      fdvUsd,
      volume24hUsd: vol24h,
      change1hPct: Number(a.price_change_percentage?.h1 ?? 0) || 0,
      ageHours,
      buys24h: buys,
      sells24h: sells,
      liqToFdvPct,
      flags,
      riskRating,
      receiptId,
    };
  });

  return pools;
}

export function isStablecoinSymbol(sym: string): boolean {
  return STABLE_SYMBOLS.has(sym.trim().toUpperCase());
}
