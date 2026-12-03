import { describe, expect, it } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { ReceiptLedger } from "../src/lib/coingecko/client";
import { verifyGroundedClaims } from "../src/lib/agent/verifier";
import { DEFAULT_TREASURY_POLICY, evaluateTreasuryPolicy } from "../src/lib/agent/policy";
import { deriveSquadsV4VaultPda, computeEvidenceRootHash } from "../src/lib/solana/squads";
import type { VaultHolding } from "../src/lib/coingecko/queries";

describe("Cryptographic Claim-Verification Engine (Zero-Hallucination Guard)", () => {
  it("verifies exact and derived receipt figures at 100% grounded score", () => {
    const ledger = new ReceiptLedger();
    const r1 = ledger.record({
      prefix: "CG",
      provider: "coingecko",
      toolName: "get_solana_vault_balances",
      endpoint: "/onchain/wallets/test/balances",
      params: "networks=solana",
      status: 200,
      latencyMs: 42,
      cacheHit: false,
      timestamp: "2026-12-01T18:00:00Z",
      payloadSha256: "abcdef1234567890",
      docsUrl: "https://docs.coingecko.com/reference/wallet-token-balances",
    });
    ledger.addFact(r1, "$.total_value_usd", "Total NAV", 3_985_836, "usd");
    ledger.addFact(r1, "$.balances[0].value_usd", "USDC Value", 1_225_801, "usd");

    const derived = [
      { receiptId: r1, pointer: "$.derived.weight[USDC]", label: "USDC Weight", value: 30.75, unit: "pct" as const },
    ];

    const memo = "Vault NAV is $3,985,836 [CG-R1] with USDC holding $1,225,801 (30.8%).";
    const rep = verifyGroundedClaims(memo, ledger.facts, derived);

    expect(rep.totalNumericClaims).toBe(3);
    expect(rep.ungroundedCount).toBe(0);
    expect(rep.groundedScorePct).toBe(100);
    expect(rep.passedStrictZeroHallucination).toBe(true);
  });

  it("adversarially catches invented / hallucinated LLM numbers immediately", () => {
    const ledger = new ReceiptLedger();
    const r1 = ledger.record({
      prefix: "CG",
      provider: "coingecko",
      toolName: "get_solana_vault_balances",
      endpoint: "/onchain/wallets/test/balances",
      params: "networks=solana",
      status: 200,
      latencyMs: 12,
      cacheHit: true,
      timestamp: "2026-12-01T18:00:00Z",
      payloadSha256: "1122334455667788",
      docsUrl: "https://docs.coingecko.com",
    });
    ledger.addFact(r1, "$.total_value_usd", "Total NAV", 1_000_000, "usd");

    // Inject two completely fabricated LLM figures: $777,420 and 63.4%
    const hallucinatedMemo = "Vault holds $1,000,000 [CG-R1], with invented exposure of $777,420 (63.4%).";
    const rep = verifyGroundedClaims(hallucinatedMemo, ledger.facts, []);

    expect(rep.totalNumericClaims).toBe(3);
    expect(rep.verifiedExactCount).toBe(1);
    expect(rep.ungroundedCount).toBe(2);
    expect(rep.passedStrictZeroHallucination).toBe(false);
    expect(rep.groundedScorePct).toBeCloseTo(33.33, 1);
  });
});

describe("Autonomous 6-Policy Treasury Engine", () => {
  const baseHolding = (overrides: Partial<VaultHolding>): VaultHolding => ({
    mint: "So11111111111111111111111111111111111111112",
    symbol: "SOL",
    name: "Wrapped SOL",
    decimals: 9,
    coinId: "solana",
    balanceUi: 1000,
    priceUsd: 100,
    valueUsd: 100_000,
    change24hPct: 2.5,
    weightPct: 50,
    isStablecoin: false,
    isRwaXstock: false,
    topPoolAddress: "pool1",
    topPoolReserveUsd: 10_000_000,
    gtScore: 90,
    mintAuthority: "no",
    freezeAuthority: "no",
    top10ExLpPct: 12,
    rwaCompositePriceUsd: null,
    rwaBasisBps: null,
    ...overrides,
  });

  it("triggers CONCENTRATION_DRIFT and computes exact rebalance excess & TWAP tranches", () => {
    const res = evaluateTreasuryPolicy({
      totalValueUsd: 200_000,
      holdings: [
        baseHolding({ symbol: "SOL", valueUsd: 120_000, weightPct: 60 }), // 60% > 35% cap -> $50,000 excess!
        baseHolding({ mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", isStablecoin: true, priceUsd: 1.0, valueUsd: 80_000, weightPct: 40 }),
      ],
      catalysts: [],
      policy: DEFAULT_TREASURY_POLICY,
      balancesReceiptId: "CG-R1",
      liquidityReceiptId: "CG-R2",
    });

    expect(res.overallStatus).toBe("ACTION_REQUIRED");
    expect(res.rebalanceCandidates.length).toBe(1);
    expect(res.rebalanceCandidates[0].excessUsd).toBeCloseTo(50_000, 2);
    expect(res.alerts.some((a) => a.rule === "CONCENTRATION_DRIFT" && a.severity === "CRITICAL")).toBe(true);
  });

  it("triggers STABLECOIN_DEPEG, EXIT_LIQUIDITY_TRAP, and SPL_SECURITY_RISK while exempting xStock issuer authority", () => {
    const res = evaluateTreasuryPolicy({
      totalValueUsd: 500_000,
      holdings: [
        baseHolding({ mint: "usdc", symbol: "USDC", isStablecoin: true, priceUsd: 0.992, valueUsd: 200_000, weightPct: 40 }), // 80 bps depeg > 30 bps
        baseHolding({ mint: "meme", symbol: "RISKY", valueUsd: 100_000, weightPct: 20, topPoolReserveUsd: 150_000, mintAuthority: "yes", top10ExLpPct: 72 }),
        baseHolding({ mint: "xstock", symbol: "NVDAx", isRwaXstock: true, valueUsd: 100_000, weightPct: 20, mintAuthority: "yes", freezeAuthority: "yes", rwaCompositePriceUsd: 150, rwaBasisBps: 145 }),
      ],
      catalysts: [],
      policy: DEFAULT_TREASURY_POLICY,
      balancesReceiptId: "CG-R1",
      liquidityReceiptId: "CG-R2",
    });

    expect(res.alerts.some((a) => a.rule === "STABLECOIN_DEPEG")).toBe(true);
    expect(res.alerts.some((a) => a.rule === "EXIT_LIQUIDITY_TRAP" && a.symbol === "RISKY")).toBe(true);
    expect(res.alerts.some((a) => a.rule === "SPL_SECURITY_RISK" && a.symbol === "RISKY")).toBe(true);
    // NVDAx must NOT be flagged for SPL mint/freeze authority, ONLY for RWA basis drift!
    expect(res.alerts.some((a) => a.rule === "SPL_SECURITY_RISK" && a.symbol === "NVDAx")).toBe(false);
    expect(res.alerts.some((a) => a.rule === "RWA_BASIS_DRIFT" && a.symbol === "NVDAx")).toBe(true);
  });
});

describe("Squads v4 PDA Derivation & Evidence Root Hashing", () => {
  it("derives valid deterministic off-curve Squads v4 Vault PDA and SHA-256 evidence root", () => {
    const pda1 = deriveSquadsV4VaultPda("4GQeEya6ZTwvXre4Br6ZfDyfe2WQMkcDz2QbkJZazVqS", 0);
    const pda2 = deriveSquadsV4VaultPda("4GQeEya6ZTwvXre4Br6ZfDyfe2WQMkcDz2QbkJZazVqS", 0);
    const pdaIdx1 = deriveSquadsV4VaultPda("4GQeEya6ZTwvXre4Br6ZfDyfe2WQMkcDz2QbkJZazVqS", 1);
    expect(pda1).toBe(pda2);
    expect(pda1).not.toBe(pdaIdx1);
    expect(PublicKey.isOnCurve(new PublicKey(pda1).toBytes())).toBe(false);

    const root = computeEvidenceRootHash(["abc123", "def456"]);
    expect(root).toMatch(/^[a-f0-9]{24}$/);
  });
});

describe("Squads v4 Transaction & Proposal PDA Suite", () => {
  it("derives distinct off-curve Transaction and Proposal PDAs per tx index", async () => {
    const { deriveSquadsV4TransactionPda, deriveSquadsV4ProposalPda } = await import("../src/lib/solana/squads");
    const ms = "2AQdpHJ2JpcEgPiATUXjQxA8QmafFegfQwSLWSprPicm";
    const tx1 = deriveSquadsV4TransactionPda(ms, 1n);
    const tx2 = deriveSquadsV4TransactionPda(ms, 2n);
    const prop1 = deriveSquadsV4ProposalPda(ms, 1n);
    expect(tx1).not.toBe(tx2);
    expect(tx1).not.toBe(prop1);
    expect(PublicKey.isOnCurve(new PublicKey(tx1).toBytes())).toBe(false);
    expect(PublicKey.isOnCurve(new PublicKey(prop1).toBytes())).toBe(false);
  });
});

import { runAdversarialRiskCommittee } from "../src/lib/agent/committee";

describe("3-Agent Adversarial Risk Committee", () => {
  it("produces 3 receipt-grounded agent seats and ratifies a compliant hold", () => {
    const decision = runAdversarialRiskCommittee({
      totalValueUsd: 500_000,
      holdings: [
        {
          mint: "So11111111111111111111111111111111111111112",
          symbol: "SOL",
          name: "Solana",
          decimals: 9,
          coinId: "solana",
          balanceUi: 5000,
          priceUsd: 70,
          valueUsd: 350_000,
          change24hPct: -1.2,
          weightPct: 70,
          isStablecoin: false,
          isRwaXstock: false,
          topPoolAddress: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
          topPoolReserveUsd: 12_000_000,
          gtScore: 95,
          mintAuthority: "no",
          freezeAuthority: "no",
          top10ExLpPct: 12,
          rwaCompositePriceUsd: null,
          rwaBasisBps: null,
        },
      ],
      alerts: [],
      proposal: {
        proposalId: "SG-TEST1",
        squadsProgramId: "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf",
        multisigOrVaultAddress: "2AQdpHJ2JpcEgPiATUXjQxA8QmafFegfQwSLWSprPicm",
        derivedSquadsVaultPda: "VaultPda111",
        createdAt: new Date().toISOString(),
        actionType: "HOLD_COMPLIANT",
        title: "Hold",
        rationale: "Hold",
        evidenceRootSha256: "abc",
        tranches: [],
        squadsCliHint: "# hold",
      },
      facts: [
        { receiptId: "CG-R1", pointer: "$.total_value_usd", label: "NAV", value: 500_000, unit: "usd" },
        { receiptId: "CG-R1", pointer: "$.balances[0].value_usd", label: "SOL USD", value: 350_000, unit: "usd" },
        { receiptId: "CG-R1", pointer: "$.balances[0].weight_pct", label: "SOL Weight", value: 70, unit: "pct" },
      ],
      derivedFacts: [],
      primaryReceiptId: "CG-R1",
      depthReceiptId: "CG-R2",
    });
    expect(decision.turns).toHaveLength(3);
    expect(decision.unanimousGrounded).toBe(true);
    expect(decision.totalInventedClaims).toBe(0);
    expect(decision.consensus).toBe("HOLD_COMPLIANT");
  });
});

describe("Zero-Hallucination Verifier sign and unit enforcement", () => {
  it("rejects inverted signs (-$100,000) and mismatched units (100000%) against $100,000 USD fact", () => {
    const rep = verifyGroundedClaims(
      "Treasury NAV is -$100,000 and 100000% while true value is $100,000 [CG-R1].",
      [{ receiptId: "CG-R1", pointer: "$.total_value_usd", label: "Treasury NAV", value: 100_000, unit: "usd" }],
      []
    );
    expect(rep.verifiedExactCount).toBe(1);
    expect(rep.ungroundedCount).toBe(2);
    expect(rep.passedStrictZeroHallucination).toBe(false);
  });
});

import { decodeSquadsV4MultisigBuffer, SQUADS_V4_MULTISIG_DISCRIMINATOR } from "../src/lib/solana/squads-onchain";

describe("Solana Mainnet Squads v4 Multisig Binary Decoder", () => {
  it("decodes threshold, timeLock, transactionIndex, and members from Anchor binary buffer", () => {
    const createKey = new PublicKey("2AQdpHJ2JpcEgPiATUXjQxA8QmafFegfQwSLWSprPicm").toBuffer();
    const configAuth = new PublicKey("11111111111111111111111111111111").toBuffer();
    const member1 = new PublicKey("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM").toBuffer();
    const member2 = new PublicKey("vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg").toBuffer();

    const buf = Buffer.alloc(8 + 32 + 32 + 2 + 4 + 8 + 8 + 1 + 1 + 4 + 2 * 33);
    SQUADS_V4_MULTISIG_DISCRIMINATOR.copy(buf, 0);
    createKey.copy(buf, 8);
    configAuth.copy(buf, 40);
    buf.writeUInt16LE(2, 72); // threshold = 2
    buf.writeUInt32LE(300, 74); // timeLock = 300s
    buf.writeBigUInt64LE(14n, 78); // transactionIndex = 14
    buf.writeBigUInt64LE(12n, 86); // staleTransactionIndex = 12
    buf.writeUInt8(0, 94); // rent_collector = None
    buf.writeUInt8(254, 95); // bump
    buf.writeUInt32LE(2, 96); // 2 members
    member1.copy(buf, 100);
    buf.writeUInt8(7, 132);
    member2.copy(buf, 133);
    buf.writeUInt8(7, 165);

    const decoded = decodeSquadsV4MultisigBuffer(buf);
    expect(decoded).not.toBeNull();
    expect(decoded!.threshold).toBe(2);
    expect(decoded!.timeLockSeconds).toBe(300);
    expect(decoded!.transactionIndex).toBe("14");
    expect(decoded!.memberCount).toBe(2);
    expect(decoded!.membersSample[0].key).toBe("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
    // Must reject non-Multisig Squads accounts with wrong 8-byte Anchor discriminator
    const wrongDisc = Buffer.from(buf);
    wrongDisc[0] ^= 0xff;
    expect(decodeSquadsV4MultisigBuffer(wrongDisc)).toBeNull();
  });
});
