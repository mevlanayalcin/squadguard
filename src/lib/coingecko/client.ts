import crypto from "node:crypto";

const PRO_BASE = "https://pro-api.coingecko.com/api/v3";

export interface GroundedFact {
  receiptId: string;
  pointer: string;
  label: string;
  value: number;
  unit: "usd" | "pct" | "bps" | "count" | "price";
}

export interface ToolCallReceipt {
  receiptId: string; // e.g. CG-R1, JUP-R2, SOL-R3
  provider: "coingecko" | "jupiter" | "solana-rpc";
  toolName: string;
  endpoint: string;
  params: string;
  status: number;
  latencyMs: number;
  cacheHit: boolean;
  timestamp: string;
  payloadSha256: string;
  docsUrl: string;
  factsCount: number;
}

const DOCS_MAP: Array<[RegExp, string]> = [
  [/^\/onchain\/wallets\/[^/]+\/balances/, "https://docs.coingecko.com/reference/wallet-token-balances"],
  [/^\/onchain\/networks\/[^/]+\/tokens\/multi/, "https://docs.coingecko.com/reference/tokens-data-contract-addresses"],
  [/^\/onchain\/networks\/[^/]+\/tokens\/[^/]+\/info/, "https://docs.coingecko.com/reference/token-info-contract-address"],
  [/^\/onchain\/networks\/[^/]+\/tokens\/[^/]+\/top_holders/, "https://docs.coingecko.com/reference/top-token-holders-token-address"],
  [/^\/onchain\/pools\/megafilter/, "https://docs.coingecko.com/reference/pools-megafilter"],
  [/^\/rwas\/issuers/, "https://docs.coingecko.com/reference/rwas-issuers-id"],
  [/^\/coins\/markets/, "https://docs.coingecko.com/reference/coins-markets"],
  [/^\/news/, "https://docs.coingecko.com/reference/news"],
  [/^\/insights/, "https://docs.coingecko.com/reference/insights"],
  [/^\/key/, "https://docs.coingecko.com/reference/api-usage"],
];

function resolveDocsUrl(path: string): string {
  for (const [re, url] of DOCS_MAP) {
    if (re.test(path)) return url;
  }
  return "https://docs.coingecko.com/reference/endpoint-overview";
}

export class ReceiptLedger {
  public receipts: ToolCallReceipt[] = [];
  public facts: GroundedFact[] = [];
  private seq = 0;

  public record(input: Omit<ToolCallReceipt, "receiptId" | "factsCount"> & { prefix: "CG" | "JUP" | "SOL" }): string {
    this.seq += 1;
    const receiptId = `${input.prefix}-R${this.seq}`;
    this.receipts.push({
      receiptId,
      provider: input.provider,
      toolName: input.toolName,
      endpoint: input.endpoint,
      params: input.params,
      status: input.status,
      latencyMs: input.latencyMs,
      cacheHit: input.cacheHit,
      timestamp: input.timestamp,
      payloadSha256: input.payloadSha256,
      docsUrl: input.docsUrl,
      factsCount: 0,
    });
    return receiptId;
  }

  public addFact(receiptId: string, pointer: string, label: string, value: number, unit: GroundedFact["unit"]) {
    if (!Number.isFinite(value)) return;
    this.facts.push({ receiptId, pointer, label, value, unit });
    const rec = this.receipts.find((r) => r.receiptId === receiptId);
    if (rec) rec.factsCount += 1;
  }
}

interface CacheEntry {
  expiresAt: number;
  data: unknown;
  sha256: string;
  status: number;
}

const g = globalThis as unknown as { __sgCgCache?: Map<string, CacheEntry> };
const cache = (g.__sgCgCache ??= new Map<string, CacheEntry>());

export async function cgFetchWithReceipt<T>(params: {
  toolName: string;
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  ttlMs?: number;
  ledger?: ReceiptLedger;
}): Promise<{ data: T; receiptId: string }> {
  const apiKey = process.env.COINGECKO_API_KEY?.trim();
  if (!apiKey) throw new Error("COINGECKO_API_KEY is not configured in server environment.");

  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params.query ?? {})) {
    if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  }
  const qs = sp.toString();
  const cacheKey = `${params.path}?${qs}`;
  const ttlMs = params.ttlMs ?? 30_000;
  const now = Date.now();

  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    const receiptId =
      params.ledger?.record({
        prefix: "CG",
        provider: "coingecko",
        toolName: params.toolName,
        endpoint: params.path,
        params: qs,
        status: hit.status,
        latencyMs: 1,
        cacheHit: true,
        timestamp: new Date().toISOString(),
        payloadSha256: hit.sha256,
        docsUrl: resolveDocsUrl(params.path),
      }) ?? "CG-R0";
    return { data: hit.data as T, receiptId };
  }

  const started = Date.now();
  const url = `${PRO_BASE}${params.path}${qs ? `?${qs}` : ""}`;
  const res = await fetch(url, {
    headers: {
      "x-cg-pro-api-key": apiKey,
      Accept: "application/json",
      "User-Agent": "SquadGuard/1.0",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`CoinGecko ${params.path} HTTP ${res.status}: ${rawText.slice(0, 200)}`);
  }
  const sha256 = crypto.createHash("sha256").update(rawText).digest("hex").slice(0, 16);
  const data = JSON.parse(rawText) as T;

  if (ttlMs > 0) {
    cache.set(cacheKey, { data, sha256, status: res.status, expiresAt: Date.now() + ttlMs });
    if (cache.size > 300) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
  }

  const receiptId =
    params.ledger?.record({
      prefix: "CG",
      provider: "coingecko",
      toolName: params.toolName,
      endpoint: params.path,
      params: qs,
      status: res.status,
      latencyMs: Date.now() - started,
      cacheHit: false,
      timestamp: new Date().toISOString(),
      payloadSha256: sha256,
      docsUrl: resolveDocsUrl(params.path),
    }) ?? "CG-R0";

  return { data, receiptId };
}
