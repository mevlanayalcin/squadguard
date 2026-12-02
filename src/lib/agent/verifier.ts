import type { GroundedFact } from "../coingecko/client";

export interface VerifiedClaim {
  rawToken: string;
  parsedValue: number;
  unitHint: "usd" | "pct" | "bps" | "count";
  status: "VERIFIED_EXACT" | "VERIFIED_DERIVED" | "UNGROUNDED_HALLUCINATION";
  receiptId: string | null;
  pointer: string | null;
  matchedLabel: string | null;
}

export interface GroundingVerificationReport {
  totalNumericClaims: number;
  verifiedExactCount: number;
  verifiedDerivedCount: number;
  ungroundedCount: number;
  groundedScorePct: number;
  passedStrictZeroHallucination: boolean;
  claims: VerifiedClaim[];
}

function parseShorthandNumber(raw: string): { value: number; unitHint: VerifiedClaim["unitHint"] } | null {
  const clean = raw.trim();
  let unitHint: VerifiedClaim["unitHint"] = "count";
  let str = clean;

  if (str.endsWith("bps")) {
    unitHint = "bps";
    str = str.slice(0, -3).trim();
  } else if (str.endsWith("%")) {
    unitHint = "pct";
    str = str.slice(0, -1).trim();
  } else if (str.startsWith("$") || str.startsWith("-$") || str.startsWith("+$")) {
    unitHint = "usd";
    str = str.replace("$", "");
  }

  let mult = 1;
  const last = str.slice(-1).toUpperCase();
  if (last === "B") { mult = 1e9; str = str.slice(0, -1); }
  else if (last === "M") { mult = 1e6; str = str.slice(0, -1); }
  else if (last === "K") { mult = 1e3; str = str.slice(0, -1); }

  const num = Number(str.replace(/,/g, ""));
  if (!Number.isFinite(num)) return null;
  return { value: num * mult, unitHint };
}

/**
 * Scans EVERY quantitative claim ($USD, %, bps) in an agent-authored memo or Q&A answer
 * and verifies it against the SHA-256 Tool-Call Receipt Fact Ledger (exact match within
 * display rounding tolerance OR explicitly registered derived facts from policy math).
 * Any number not present in the receipt/derived ledger is flagged as UNGROUNDED_HALLUCINATION.
 */
export function verifyGroundedClaims(
  text: string,
  facts: GroundedFact[],
  derivedFacts: GroundedFact[] = []
): GroundingVerificationReport {
  // Strip citation tags [CG-R1] and timestamps/dates before scanning numeric claims
  const scrubbed = text
    .replace(/\[(?:CG|JUP|SOL)-R\d+\]/g, "")
    .replace(/\b20\d{2}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}Z?)?\b/g, "");

  // Match quantitative tokens: $1,234.56, $3.99M, +12.4 bps, -3.50%, 35.5%
  const regex = /(?:[+-]?\$[0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?[KMBkmb]?|[+-]?\$[0-9]+(?:\.[0-9]+)?[KMBkmb]?|[+-]?[0-9]+(?:\.[0-9]+)?\s?bps|[+-]?[0-9]+(?:\.[0-9]+)?%)/g;

  const matches = scrubbed.match(regex) ?? [];
  const claims: VerifiedClaim[] = [];

  const unitsCompatible = (hint: string, factUnit: string): boolean => {
    if (hint === "usd") return factUnit === "usd" || factUnit === "price";
    if (hint === "pct") return factUnit === "pct";
    if (hint === "bps") return factUnit === "bps";
    return true;
  };

  const matchesFact = (val: number, unitHint: string, fact: GroundedFact): boolean => {
    if (!unitsCompatible(unitHint, fact.unit)) return false;
    const absFact = Math.abs(fact.value);
    const relTol = absFact > 1000 ? 0.015 : 0.01;
    const absTol = fact.unit === "price" && absFact < 1 ? 0.001 : 0.15;
    return Math.abs(val - fact.value) <= Math.max(absTol, absFact * relTol);
  };

  for (const rawToken of matches) {
    const parsed = parseShorthandNumber(rawToken);
    if (!parsed) continue;

    // 1. Check direct raw receipt facts first
    const exact = facts.find((f) => matchesFact(parsed.value, parsed.unitHint, f));
    if (exact) {
      claims.push({
        rawToken,
        parsedValue: parsed.value,
        unitHint: parsed.unitHint,
        status: "VERIFIED_EXACT",
        receiptId: exact.receiptId,
        pointer: exact.pointer,
        matchedLabel: exact.label,
      });
      continue;
    }

    // 2. Check deterministic policy-derived facts (computed strictly from receipt facts)
    const derived = derivedFacts.find((f) => matchesFact(parsed.value, parsed.unitHint, f));
    if (derived) {
      claims.push({
        rawToken,
        parsedValue: parsed.value,
        unitHint: parsed.unitHint,
        status: "VERIFIED_DERIVED",
        receiptId: derived.receiptId,
        pointer: derived.pointer,
        matchedLabel: derived.label,
      });
      continue;
    }

    // 3. Flag invented / ungrounded number!
    claims.push({
      rawToken,
      parsedValue: parsed.value,
      unitHint: parsed.unitHint,
      status: "UNGROUNDED_HALLUCINATION",
      receiptId: null,
      pointer: null,
      matchedLabel: null,
    });
  }

  const verifiedExactCount = claims.filter((c) => c.status === "VERIFIED_EXACT").length;
  const verifiedDerivedCount = claims.filter((c) => c.status === "VERIFIED_DERIVED").length;
  const ungroundedCount = claims.filter((c) => c.status === "UNGROUNDED_HALLUCINATION").length;
  const totalNumericClaims = claims.length;
  const groundedScorePct =
    totalNumericClaims > 0 ? ((verifiedExactCount + verifiedDerivedCount) / totalNumericClaims) * 100 : 100;

  return {
    totalNumericClaims,
    verifiedExactCount,
    verifiedDerivedCount,
    ungroundedCount,
    groundedScorePct,
    passedStrictZeroHallucination: ungroundedCount === 0,
    claims,
  };
}
