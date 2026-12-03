"use client";

import React, { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { Transaction } from "@solana/web3.js";
import {
  Bot,
  ShieldCheck,
  ShieldAlert,
  Play,
  Radio,
  Fingerprint,
  Download,
  Send,
  Search,
  Terminal,
  Compass,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  Sparkles,
} from "lucide-react";
import type { AutonomousRunReport } from "@/lib/agent/engine";
import type { ToolCallReceipt } from "@/lib/coingecko/client";
import type { GroundedQaResponse } from "@/lib/agent/qa";
import type { PoolShockEvent } from "@/lib/coingecko/ws-watcher";
import { VERIFIED_SOLANA_VAULTS } from "@/lib/solana/vaults";
import { ReceiptModal } from "@/components/ReceiptModal";

const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false }
);

function fmtUsd(n: number, compact = false): string {
  if (!Number.isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (compact) {
    if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  }
  return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function shortAddr(a: string) {
  return a.length > 12 ? `${a.slice(0, 5)}…${a.slice(-4)}` : a;
}

type ViewTab = "guardian" | "scout" | "history" | "mcp";

export default function SquadGuardMissionControl() {
  const { publicKey, sendTransaction } = useWallet();
  const { connection } = useConnection();

  const [view, setView] = useState<ViewTab>("guardian");
  const [vaultInput, setVaultInput] = useState(VERIFIED_SOLANA_VAULTS[1].address);
  const [maxSingleAssetPct, setMaxSingleAssetPct] = useState(35);
  const [maxExitToLiquidityPct, setMaxExitToLiquidityPct] = useState(15);
  const [maxJupiterDeviationBps, setMaxJupiterDeviationBps] = useState(150);

  const [report, setReport] = useState<AutonomousRunReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<ToolCallReceipt | null>(null);

  // Interactive Grounded Q&A
  const [question, setQuestion] = useState("");
  const [qaLoading, setQaLoading] = useState(false);
  const [qaResult, setQaResult] = useState<GroundedQaResponse | null>(null);
  const [mcpProbe, setMcpProbe] = useState<string | null>(null);
  const [onchainInspect, setOnchainInspect] = useState<{
    address: string;
    ownerProgram: string | null;
    solBalance: number;
    isSquadsV4Multisig: boolean;
    derivedVaultPda: string;
    nextTransactionIndex: string;
    nextTransactionPda: string;
    nextProposalPda: string;
    decodedMultisig: { threshold: number; memberCount: number; transactionIndex: string } | null;
  } | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [hallucinationTest, setHallucinationTest] = useState<{
    roguePromptText: string;
    circuitBreakerTriggered: boolean;
    actionTaken: string;
    verification: { totalNumericClaims: number; ungroundedCount: number; groundedScorePct: number; claims: Array<{ rawToken: string; status: string }> };
  } | null>(null);

  // Live WS Pool Shock Sentinel
  const [wsConnected, setWsConnected] = useState(false);
  const [shocks, setShocks] = useState<PoolShockEvent[]>([]);

  // Scout & History tabs
  const [scoutPools, setScoutPools] = useState<Array<{
    poolAddress: string;
    poolName: string;
    dex: string;
    reserveUsd: number;
    volume24hUsd: number;
    ageHours: number;
    liqToFdvPct: number;
    flags: string[];
    riskRating: string;
    receiptId: string;
  }>>([]);
  const [runHistory, setRunHistory] = useState<Array<{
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
  }>>([]);
  const [health, setHealth] = useState<{
    solanaSlot: number | null;
    loggedAutonomousRuns: number;
    coingeckoUsage: { current_remaining_monthly_calls: number } | null;
  } | null>(null);

  const [txNotice, setTxNotice] = useState<string | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);

  const runAudit = useCallback(
    async (addr: string) => {
      setLoading(true);
      setError(null);
      setTxNotice(null);
      setQaResult(null);
      setHallucinationTest(null);
      try {
        const res = await fetch("/api/agent/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vaultAddress: addr.trim(),
            policy: {
              maxSingleAssetPct,
              maxExitToLiquidityPct,
              maxJupiterDeviationBps,
            },
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        setReport(json);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Agent cycle failed");
      } finally {
        setLoading(false);
      }
    },
    [maxSingleAssetPct, maxExitToLiquidityPct, maxJupiterDeviationBps]
  );

  useEffect(() => {
    runAudit(VERIFIED_SOLANA_VAULTS[1].address);
    fetch("/api/health").then((r) => r.json()).then(setHealth).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (view === "scout" && scoutPools.length === 0) {
      fetch("/api/agent/scout")
        .then((r) => r.json())
        .then((j) => setScoutPools(j.pools ?? []))
        .catch(() => {});
    }
    if (view === "history") {
      fetch("/api/agent/history")
        .then((r) => r.json())
        .then((j) => setRunHistory(j.runs ?? []))
        .catch(() => {});
    }
  }, [view, scoutPools.length]);

  useEffect(() => {
    if (!report?.watchedPoolAddresses?.length) return;
    const qs = report.watchedPoolAddresses.join(",");
    const es = new EventSource(`/api/stream?pools=${encodeURIComponent(qs)}`);
    es.onmessage = (evt) => {
      try {
        const ev = JSON.parse(evt.data) as PoolShockEvent;
        if (ev.type === "status") setWsConnected(Boolean(ev.connected));
        else if (ev.type === "shock") setShocks((prev) => [ev, ...prev].slice(0, 14));
      } catch { /* ignore */ }
    };
    es.onerror = () => setWsConnected(false);
    return () => es.close();
  }, [report?.watchedPoolAddresses]);

  const askAgent = async (q: string) => {
    if (!q.trim() || !report) return;
    setQaLoading(true);
    try {
      const res = await fetch("/api/agent/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vaultAddress: report.vaultAddress, question: q }),
      });
      const j = await res.json();
      if (res.ok) setQaResult(j);
    } finally {
      setQaLoading(false);
    }
  };

  const runOnchainSquadsInspect = async (addr: string) => {
    setInspectLoading(true);
    setInspectError(null);
    try {
      const res = await fetch(`/api/squads/inspect?address=${encodeURIComponent(addr)}`);
      const j = await res.json();
      if (!res.ok) {
        setInspectError(j.error || "Mainnet RPC inspection failed");
      } else {
        setOnchainInspect(j.inspection);
      }
    } catch {
      setInspectError("Network error querying Solana Mainnet RPC.");
    } finally {
      setInspectLoading(false);
    }
  };

  const runLiveMcpProbe = async () => {
    setMcpLoading(true);
    try {
      const [listRes, pdaRes] = await Promise.all([
        fetch("/api/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
        fetch("/api/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: {
              name: "derive_squads_v4_pda",
              arguments: { multisigAddress: vaultInput, vaultIndex: 0, transactionIndex: 1 },
            },
          }),
        }),
      ]);
      const listJson = await listRes.json();
      const pdaJson = await pdaRes.json();
      setMcpProbe(JSON.stringify({ toolsList: listJson.result?.tools?.map((t: { name: string }) => t.name), squadsV4PdaCall: pdaJson.result?.structuredContent }, null, 2));
    } finally {
      setMcpLoading(false);
    }
  };

  const runHallucinationStressTest = async () => {
    if (!report) return;
    const res = await fetch("/api/agent/hallucination-test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        totalValueUsd: report.totalValueUsd,
        topSymbol: report.holdings[0]?.symbol || "SOL",
        topValueUsd: report.holdings[0]?.valueUsd || report.totalValueUsd,
        receiptId: report.receipts[0]?.receiptId || "CG-R1",
      }),
    });
    if (res.ok) setHallucinationTest(await res.json());
  };

  const signAttestation = async () => {
    if (!report) return;
    if (!publicKey) {
      setTxNotice("Connect Phantom, Solflare, or Backpack in the top bar to sign the onchain Solana Memo governance attestation.");
      return;
    }
    try {
      setTxNotice("Building Solana Memo governance attestation tx…");
      const res = await fetch("/api/agent/proposal-tx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payerAddress: publicKey.toBase58(),
          vaultAddress: report.vaultAddress,
          proposalId: report.proposal.proposalId,
          evidenceRootSha256: report.proposal.evidenceRootSha256,
          actionType: report.proposal.actionType,
          groundedScorePct: Math.round(report.verification.groundedScorePct),
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Tx build failed");
      const tx = Transaction.from(Buffer.from(j.transactionBase64, "base64"));
      const sig = await sendTransaction(tx, connection);
      setTxNotice(`Proposal attested on Solana! Tx: ${sig}`);
    } catch (e) {
      setTxNotice(e instanceof Error ? e.message : "Transaction cancelled");
    }
  };

  const downloadSquadsJson = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report.proposal, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${report.proposal.proposalId}-squads-v4-proposal.json`;
    a.click();
  };

  const copyCli = () => {
    if (!report) return;
    navigator.clipboard.writeText(report.proposal.squadsCliHint).catch(() => {});
    setCopiedCli(true);
    setTimeout(() => setCopiedCli(false), 2000);
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-[#080c0b]/95 backdrop-blur border-b border-[#1d2d28]">
        <div className="max-w-[1480px] mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded bg-teal-500/15 border border-teal-400/50 flex items-center justify-center text-teal-300">
              <Bot className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-slate-100">SquadGuard</span>
                <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300 border border-teal-500/30">
                  AUTONOMOUS SOLANA TREASURY AGENT
                </span>
              </div>
              <div className="text-[10px] text-slate-500 hidden md:block">
                SHA-256 Grounded CoinGecko Receipts · Zero-Hallucination Claim Verifier · Squads v4 Proposal Drafter · MCP Server
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {health?.solanaSlot && (
              <div className="hidden xl:flex items-center gap-3 px-2.5 py-1 rounded bg-[#0e1513] border border-[#1d2d28] text-[11px] font-mono-num text-slate-400">
                <span>
                  Slot <strong className="text-teal-300">{health.solanaSlot.toLocaleString()}</strong>
                </span>
                <span>
                  Runs <strong className="text-slate-100">{health.loggedAutonomousRuns}</strong>
                </span>
                {health.coingeckoUsage && (
                  <span>
                    CG Quota{" "}
                    <strong className="text-emerald-400">
                      {health.coingeckoUsage.current_remaining_monthly_calls.toLocaleString()}
                    </strong>
                  </span>
                )}
              </div>
            )}
            <WalletMultiButton />
          </div>
        </div>

        <div className="max-w-[1480px] mx-auto px-4 border-t border-[#131e1b] flex items-center gap-1 overflow-x-auto">
          {[
            { id: "guardian" as const, label: "Treasury Guardian", icon: <ShieldCheck className="w-3.5 h-3.5" /> },
            { id: "scout" as const, label: "New-Pool Risk Scout", icon: <Compass className="w-3.5 h-3.5" /> },
            { id: "history" as const, label: "Autonomous Audit Log", icon: <Clock className="w-3.5 h-3.5" /> },
            { id: "mcp" as const, label: "MCP Server & CLI Daemon", icon: <Terminal className="w-3.5 h-3.5" /> },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setView(t.id)}
              className={`px-3.5 py-2 text-xs flex items-center gap-1.5 border-b-2 transition whitespace-nowrap ${
                view === t.id
                  ? "border-teal-400 text-slate-100 font-semibold"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <span className={view === t.id ? "text-teal-400" : "text-slate-500"}>{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-[1480px] w-full mx-auto px-4 py-4">
        {view === "guardian" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* LEFT RAIL: MONITORED VAULTS & AUTONOMOUS POLICY CONFIG */}
            <div className="lg:col-span-3 space-y-4">
              <div className="sg-card p-3.5 space-y-3">
                <div className="text-xs font-semibold text-slate-100 flex items-center justify-between">
                  <span>Monitored Solana Vault</span>
                  {publicKey && (
                    <button
                      onClick={() => {
                        const pk = publicKey.toBase58();
                        setVaultInput(pk);
                        runAudit(pk);
                      }}
                      className="text-[10px] font-mono-num text-teal-400 hover:underline"
                    >
                      Use Connected
                    </button>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runAudit(vaultInput);
                  }}
                  className="space-y-2"
                >
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      value={vaultInput}
                      onChange={(e) => setVaultInput(e.target.value)}
                      placeholder="Solana wallet or Squads vault…"
                      className="w-full bg-[#080c0b] border border-[#243b34] rounded pl-8 pr-2.5 py-1.5 text-xs font-mono-num text-slate-100"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-1.5 rounded bg-teal-500 hover:bg-teal-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {loading ? "Agent Running 6 Steps…" : "Run Autonomous Audit Cycle"}
                  </button>
                </form>

                <div className="space-y-1.5 pt-2 border-t border-[#1d2d28]">
                  <div className="text-[10px] uppercase text-slate-500 font-mono-num">
                    Live Mainnet Treasury Presets
                  </div>
                  {VERIFIED_SOLANA_VAULTS.map((v) => (
                    <button
                      key={v.id}
                      onClick={() => {
                        setVaultInput(v.address);
                        runAudit(v.address);
                      }}
                      className={`w-full text-left p-2.5 rounded border transition ${
                        report?.vaultAddress === v.address
                          ? "border-teal-400/70 bg-teal-500/10"
                          : "border-[#1d2d28] bg-[#080c0b] hover:border-[#2c473e]"
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-100">{v.label}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{v.description}</div>
                      <div className="text-[10px] font-mono-num text-slate-500 mt-1">{shortAddr(v.address)}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Autonomous Policy Thresholds */}
              <div className="sg-card p-3.5 space-y-3">
                <div className="text-xs font-semibold text-slate-100">Autonomous Policy Guardrails</div>
                <div className="space-y-2.5 text-xs font-mono-num">
                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-slate-400">Max Single Asset %</span>
                      <span className="text-teal-300">{maxSingleAssetPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={75}
                      step={5}
                      value={maxSingleAssetPct}
                      onChange={(e) => setMaxSingleAssetPct(Number(e.target.value))}
                      className="w-full accent-teal-400"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-slate-400">Max Exit / Pool Depth</span>
                      <span className="text-teal-300">{maxExitToLiquidityPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={50}
                      step={5}
                      value={maxExitToLiquidityPct}
                      onChange={(e) => setMaxExitToLiquidityPct(Number(e.target.value))}
                      className="w-full accent-teal-400"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-slate-400">Max Jupiter Deviation</span>
                      <span className="text-teal-300">{maxJupiterDeviationBps} bps</span>
                    </div>
                    <input
                      type="range"
                      min={50}
                      max={300}
                      step={25}
                      value={maxJupiterDeviationBps}
                      onChange={(e) => setMaxJupiterDeviationBps(Number(e.target.value))}
                      className="w-full accent-teal-400"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-slate-500">
                  Adjusting thresholds and re-running recalculates policy triggers, TWAP tranches, and Jupiter guards live.
                </p>
              </div>
            </div>

            {/* CENTER STAGE: AUTONOMOUS TRACE, ZERO-HALLUCINATION VERIFIER & GROUNDED BRIEF */}
            <div className="lg:col-span-5 space-y-4">
              {error && (
                <div className="p-3 rounded border border-rose-500/40 bg-rose-500/10 text-rose-200 text-xs font-mono-num">
                  {error}
                </div>
              )}

              {loading && !report && (
                <div className="sg-card p-10 text-center text-xs font-mono-num text-slate-400">
                  Executing 6-step autonomous audit across CoinGecko Pro API, Jupiter Swap v1, and Squads v4 PDA…
                </div>
              )}

              {report && (
                <>
                                    {/* 24/7 Autonomous Daemon Telemetry Timeline + Mainnet Squads Account Decoder */}
                  {true && (
                    <div className="sg-card p-4 border border-emerald-500/25 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[10px] font-mono-num uppercase tracking-wider text-emerald-400">
                            Unattended 24/7 Systemd Daemon · Continuous Production Telemetry
                          </div>
                          <h3 className="text-sm font-semibold text-slate-100">
                            Autonomous 24/7 Daemon Telemetry ({runHistory.length} Verified Live Runs)
                          </h3>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => runOnchainSquadsInspect(vaultInput)}
                            disabled={inspectLoading}
                            className="px-2.5 py-1 rounded bg-teal-600/20 hover:bg-teal-600/35 border border-teal-500/40 text-teal-200 text-[11px] font-mono-num font-semibold"
                          >
                            {inspectLoading ? "Reading Mainnet…" : "Inspect Vault on Mainnet"}
                          </button>
                          <button
                            onClick={() => runOnchainSquadsInspect("HyQ21r2936wht7Tu3XXergJwM7bELnxJg3Yj4A6BUmFo")}
                            disabled={inspectLoading}
                            className="px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[11px] font-mono-num font-semibold"
                          >
                            Decode Live 3/6 Squads v4 Multisig
                          </button>
                          <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[11px] font-mono-num font-semibold">
                            {runHistory.length > 0
                              ? `${runHistory.filter((r) => (r.groundedScorePct ?? 100) >= 99.9).length}/${runHistory.length} 100% GROUNDED`
                              : "DAEMON ACTIVE"}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                        <div className="md:col-span-8">
                          <svg viewBox="0 0 540 92" className="w-full h-24 rounded bg-[#080d0c] border border-[#1d2d28]">
                            {(() => {
                              const ordered = [...runHistory].slice(0, 60).reverse();
                              const n = Math.max(1, ordered.length - 1);
                              const toX = (i: number) => 16 + (i / n) * 508;
                              const toY = (score: number) => 76 - (Math.min(100, Math.max(0, score)) / 100) * 60;
                              const pts = ordered.map((r, i) => `${toX(i).toFixed(1)},${toY(r.riskScore).toFixed(1)}`).join(" ");
                              return (
                                <>
                                  <line x1="16" y1={toY(50)} x2="524" y2={toY(50)} stroke="#1d2d28" strokeDasharray="3 3" />
                                  <polyline fill="none" stroke="#14b8a6" strokeWidth="2.2" strokeLinejoin="round" points={pts} />
                                  <text x="16" y="88" fontSize="9" fontFamily="monospace" fill="#64748b">
                                    {ordered[0]?.timestamp?.slice(5, 16).replace("T", " ")} UTC
                                  </text>
                                  <text x="524" y="88" textAnchor="end" fontSize="9" fontFamily="monospace" fill="#94a3b8">
                                    Latest: {ordered[ordered.length - 1]?.timestamp?.slice(5, 16).replace("T", " ")} UTC (Risk {ordered[ordered.length - 1]?.riskScore}/100)
                                  </text>
                                </>
                              );
                            })()}
                          </svg>
                        </div>
                        <div className="md:col-span-4 space-y-1.5 text-[11px] font-mono-num text-slate-300">
                          <div className="flex justify-between">
                            <span className="text-slate-500">Logged Runs:</span>
                            <span className="text-emerald-300 font-bold">{runHistory.length} continuous</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Cadence:</span>
                            <span>Every 30m (systemd)</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Latest Run ID:</span>
                            <span className="text-teal-300">{runHistory[0]?.runId}</span>
                          </div>
                        </div>
                      </div>

                      {inspectError && (
                        <div className="rounded bg-red-500/10 border border-red-500/30 px-3 py-2 text-[11px] font-mono-num text-red-300">
                          {inspectError}
                        </div>
                      )}
                      {onchainInspect && (
                        <div className="rounded bg-[#080d0c] border border-teal-500/30 p-3 text-[11px] font-mono-num space-y-1 text-slate-300">
                          <div className="text-teal-300 font-semibold">
                            Solana Mainnet RPC Inspection ({onchainInspect.isSquadsV4Multisig ? "Decoded Squads v4 Multisig" : "Live Mainnet Account + Derived Squads v4 PDAs"})
                          </div>
                          <div>
                            Owner: <span className="text-slate-100">{onchainInspect.ownerProgram || "Uninitialized"}</span> · Native SOL: <span className="text-emerald-300">{onchainInspect.solBalance} SOL</span>
                            {onchainInspect.decodedMultisig && (
                              <span> · Threshold: <strong className="text-emerald-300">{onchainInspect.decodedMultisig.threshold}/{onchainInspect.decodedMultisig.memberCount}</strong> · TxIndex: {onchainInspect.decodedMultisig.transactionIndex}</span>
                            )}
                          </div>
                          <div className="truncate text-slate-400">
                            Vault PDA: {onchainInspect.derivedVaultPda} · Next Proposal PDA (#{onchainInspect.nextTransactionIndex}): {onchainInspect.nextProposalPda}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 3-Agent Adversarial Risk Committee */}
                  {report.committee && (
                    <div className="sg-card p-4 border border-teal-500/25 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[10px] font-mono-num uppercase tracking-wider text-teal-400">
                            Multi-Agent Adversarial Deliberation · CoinGecko Receipt-Bound
                          </div>
                          <h3 className="text-sm font-semibold text-slate-100">
                            3-Agent Risk Committee Transcript
                          </h3>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-semibold ${
                            report.committee.unanimousGrounded
                              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                              : "bg-red-500/20 text-red-300 border border-red-500/30"
                          }`}
                        >
                          CONSENSUS: {report.committee.consensus} · {report.committee.totalVerifiedClaims} VERIFIED / {report.committee.totalInventedClaims} INVENTED
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                        {report.committee.turns.map((turn) => (
                          <div
                            key={turn.seat}
                            className="rounded-lg bg-[#080d0c] border border-[#1d2d28] p-3 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-1 text-[10px] font-mono-num">
                              <span className="font-semibold text-teal-300">{turn.roleTitle}</span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">
                                {turn.stance}
                              </span>
                            </div>
                            <p className="text-[11px] leading-relaxed text-slate-300">
                              {turn.statement}
                            </p>
                            <div className="text-[10px] font-mono-num text-emerald-400">
                              {turn.grounding.totalNumericClaims === 0 ? "Policy attestation (0 invented)" : `${turn.grounding.groundedScorePct.toFixed(0)}% grounded (${turn.grounding.ungroundedCount} invented)`}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Zero-Hallucination Grounding Scoreboard */}
                  <div className="sg-card p-3.5 border-teal-500/40">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        <span className="text-xs font-bold text-slate-100">
                          Cryptographic Zero-Hallucination Verification
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-mono-num text-xs font-bold">
                        {report.verification.groundedScorePct.toFixed(0)}% GROUNDED ·{" "}
                        {report.verification.ungroundedCount} INVENTED
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">
                        Click any number below to inspect its SHA-256 JSON pointer, or test the circuit-breaker:
                      </span>
                      <button
                        onClick={runHallucinationStressTest}
                        className="px-2 py-0.5 rounded border border-rose-500/50 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 font-mono-num text-[10px] shrink-0"
                      >
                        Test Hallucination Blocker
                      </button>
                    </div>
                    {hallucinationTest && (
                      <div className="mt-2 p-2.5 rounded bg-rose-950/40 border border-rose-500/50 text-[11px] space-y-1">
                        <div className="flex items-center justify-between font-mono-num text-rose-300 font-bold">
                          <span>CIRCUIT-BREAKER TRIGGERED: {hallucinationTest.actionTaken}</span>
                          <span>{hallucinationTest.verification.ungroundedCount} INVENTED CAUGHT</span>
                        </div>
                        <p className="text-slate-300">{hallucinationTest.roguePromptText}</p>
                        <div className="flex flex-wrap gap-1 font-mono-num text-[10px]">
                          {hallucinationTest.verification.claims.map((c, i) => (
                            <span
                              key={i}
                              className={`px-1.5 py-0.5 rounded ${c.status === "UNGROUNDED_HALLUCINATION" ? "bg-rose-500/30 text-rose-200 border border-rose-400" : "bg-emerald-500/20 text-emerald-300"}`}
                            >
                              {c.rawToken}: {c.status === "UNGROUNDED_HALLUCINATION" ? "BLOCKED" : "VERIFIED"}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1.5 font-mono-num text-[10px]">
                      {report.verification.claims.slice(0, 10).map((c, idx) => (
                        <button
                          key={`${c.rawToken}-${idx}`}
                          onClick={() => {
                            const r = report.receipts.find((x) => x.receiptId === c.receiptId);
                            if (r) setActiveReceipt(r);
                          }}
                          className={`px-1.5 py-0.5 rounded border ${
                            c.status === "UNGROUNDED_HALLUCINATION"
                              ? "bg-rose-500/20 border-rose-500/50 text-rose-200"
                              : "bg-[#080c0b] border-[#243b34] text-teal-200 hover:border-teal-400"
                          }`}
                          title={`${c.status} -> ${c.matchedLabel ?? "Unmatched"} (${c.pointer ?? "none"})`}
                        >
                          {c.rawToken} <span className="text-slate-500">[{c.receiptId ?? "ERR"}]</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Grounded Agent Brief */}
                  <div className="sg-card p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-teal-400" />
                        Autonomous Treasury Memo ({report.runId})
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono-num font-bold border ${
                          report.overallStatus === "ACTION_REQUIRED"
                            ? "bg-rose-500/15 text-rose-300 border-rose-500/40"
                            : report.overallStatus === "ATTENTION"
                              ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                              : "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                        }`}
                      >
                        {report.overallStatus} · RISK {report.riskScore}/100
                      </span>
                    </div>

                    <div className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
                      {report.briefMarkdown.split("\n\n").map((para, i) => (
                        <p key={i} className="bg-[#080c0b] p-2.5 rounded border border-[#1a2824]">
                          {para.replace(/\*\*/g, "")}
                        </p>
                      ))}
                    </div>

                    {/* Clickable SHA-256 Tool-Call Receipts */}
                    <div className="pt-2 border-t border-[#1d2d28]">
                      <div className="text-[10px] font-mono-num uppercase text-slate-500 mb-1.5">
                        SHA-256 Tool-Call Receipts ({report.receipts.length} live calls — click to inspect)
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {report.receipts.map((r) => (
                          <button
                            key={r.receiptId}
                            onClick={() => setActiveReceipt(r)}
                            className="px-2 py-1 rounded bg-[#080c0b] border border-[#243b34] hover:border-teal-400 text-[10px] font-mono-num text-slate-300 flex items-center gap-1"
                          >
                            <Fingerprint className="w-3 h-3 text-teal-400" />
                            <span className="text-teal-300 font-semibold">{r.receiptId}</span>
                            <span className="text-slate-500">{r.toolName.slice(0, 22)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Interactive Ask SquadGuard Grounded Console */}
                  <div className="sg-card p-3.5 space-y-2.5">
                    <div className="text-xs font-semibold text-slate-100">
                      Ask SquadGuard (Strictly Receipt-Verified Q&A)
                    </div>
                    <form
                      className="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        askAgent(question);
                      }}
                    >
                      <input
                        value={question}
                        onChange={(e) => setQuestion(e.target.value)}
                        placeholder="Ask about rebalance sizing, exit liquidity, xStocks, or news catalysts…"
                        className="flex-1 bg-[#080c0b] border border-[#243b34] rounded px-2.5 py-1.5 text-xs text-slate-100"
                      />
                      <button
                        type="submit"
                        disabled={qaLoading}
                        className="px-3 py-1.5 rounded bg-teal-500 hover:bg-teal-400 text-slate-950 font-semibold text-xs disabled:opacity-50"
                      >
                        {qaLoading ? "Verifying…" : "Ask"}
                      </button>
                    </form>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        "Should we rebalance right now?",
                        "Where is our tightest exit liquidity?",
                        "Any CoinGecko news catalysts for our holdings?",
                        "Scout new Solana pools",
                      ].map((prompt) => (
                        <button
                          key={prompt}
                          onClick={() => {
                            setQuestion(prompt);
                            askAgent(prompt);
                          }}
                          className="px-2 py-1 rounded bg-[#080c0b] border border-[#1d2d28] hover:border-teal-500/50 text-[10px] text-slate-400 hover:text-teal-200"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                    {qaResult && (
                      <div className="p-2.5 rounded bg-[#080c0b] border border-teal-500/40 space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] font-mono-num">
                          <span className="text-teal-300 font-semibold">GROUNDED ANSWER</span>
                          <span className="text-emerald-400">
                            {qaResult.verification.groundedScorePct.toFixed(0)}% verified ({qaResult.verification.totalNumericClaims} claims, {qaResult.verification.ungroundedCount} invented)
                          </span>
                        </div>
                        <p className="text-xs text-slate-200 leading-relaxed">{qaResult.answer}</p>
                      </div>
                    )}
                  </div>

                  {/* 6-Step Execution Trace */}
                  <div className="sg-card p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-slate-100">Autonomous 6-Step Execution Trace</div>
                    <div className="space-y-1.5">
                      {report.steps.map((st) => (
                        <div
                          key={st.step}
                          className="p-2 rounded bg-[#080c0b] border border-[#1a2824] flex items-start justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono-num text-[10px] px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300">
                                {st.step}. {st.phase}
                              </span>
                              <span className="font-medium text-slate-200">{st.title}</span>
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">{st.detail}</div>
                          </div>
                          <span className="text-[10px] font-mono-num text-slate-500 shrink-0">
                            {st.durationMs}ms
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* RIGHT RAIL: SQUADS V4 PROPOSAL DRAFTER + LIVE WS SENTINEL + HOLDINGS */}
            <div className="lg:col-span-4 space-y-4">
              {report && (
                <>
                  {/* Squads v4 Multisig Proposal Draft */}
                  <div className="sg-card p-4 space-y-3 border-teal-500/30">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-100">
                        Drafted Squads v4 Multisig Action
                      </span>
                      <span className="font-mono-num text-[10px] px-2 py-0.5 rounded bg-[#080c0b] border border-[#243b34] text-teal-300">
                        {report.proposal.proposalId}
                      </span>
                    </div>

                    <div className="p-2.5 rounded bg-[#080c0b] border border-[#1d2d28] space-y-1.5 font-mono-num text-[11px]">
                      <div className="text-xs font-semibold text-slate-100 font-sans">
                        {report.proposal.title}
                      </div>
                      <div className="flex justify-between text-slate-400">
                        <span>Squads v4 Vault PDA</span>
                        <span className="text-teal-300">{shortAddr(report.derivedSquadsVaultPda)}</span>
                      </div>
                      <div className="flex justify-between text-slate-400">
                        <span>Evidence Root SHA-256</span>
                        <span className="text-amber-300">{report.proposal.evidenceRootSha256}</span>
                      </div>
                      <div className="flex justify-between text-slate-400">
                        <span>Treasury NAV</span>
                        <span className="text-slate-100 font-semibold">{fmtUsd(report.totalValueUsd, true)}</span>
                      </div>
                    </div>

                    {report.proposal.tranches.map((tr, i) => (
                      <div
                        key={i}
                        className="p-2.5 rounded bg-[#080c0b] border border-amber-500/30 space-y-1.5 text-xs font-mono-num"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-amber-300 font-semibold">
                            TRIM {tr.fromSymbol} → {tr.toSymbol}
                          </span>
                          <span className="text-slate-400">{tr.trancheCount} TWAP tranche(s)</span>
                        </div>
                        <div className="flex justify-between text-[11px]">
                          <span className="text-slate-500">Total Excess / Tranche</span>
                          <span className="text-slate-200">
                            {fmtUsd(tr.totalExcessUsd, true)} / {fmtUsd(tr.recommendedTrancheUsd, true)}
                          </span>
                        </div>
                        {tr.jupiterGuard && (
                          <div className="pt-1.5 border-t border-[#1d2d28] space-y-1 text-[11px]">
                            <div className="flex items-center justify-between">
                              <span className="text-slate-400">Jupiter Swap v1 Guard</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                  tr.jupiterGuard.guardStatus === "SAFE_TO_PROPOSE"
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : tr.jupiterGuard.guardStatus === "ELEVATED_SLIPPAGE"
                                      ? "bg-amber-500/15 text-amber-300"
                                      : "bg-rose-500/20 text-rose-300"
                                }`}
                              >
                                {tr.jupiterGuard.guardStatus}
                              </span>
                            </div>
                            <div className="flex justify-between text-slate-400">
                              <span>Quoted Out ({tr.jupiterGuard.receiptId})</span>
                              <span className="text-slate-100">
                                {fmtUsd(tr.jupiterGuard.expectedUsdcOut)} (
                                {tr.jupiterGuard.deviationBps >= 0 ? "+" : ""}
                                {tr.jupiterGuard.deviationBps.toFixed(1)} bps)
                              </span>
                            </div>
                            {tr.jupiterGuard.routeLabels.length > 0 && (
                              <div className="text-[10px] text-slate-500 truncate">
                                Route: {tr.jupiterGuard.routeLabels.join(" → ")}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ))}

                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={signAttestation}
                        className="flex-1 py-1.5 px-2.5 rounded bg-teal-500 hover:bg-teal-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5"
                      >
                        <Send className="w-3.5 h-3.5" /> Attest Onchain
                      </button>
                      <button
                        onClick={downloadSquadsJson}
                        className="py-1.5 px-2.5 rounded border border-[#243b34] bg-[#080c0b] hover:border-teal-400 text-slate-200 text-xs flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" /> Squads JSON
                      </button>
                      <button
                        onClick={copyCli}
                        className="py-1.5 px-2.5 rounded border border-[#243b34] bg-[#080c0b] hover:border-teal-400 text-slate-300 text-xs flex items-center gap-1"
                      >
                        {copiedCli ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        CLI
                      </button>
                    </div>
                    {txNotice && (
                      <div className="text-[11px] font-mono-num text-teal-300 break-all">{txNotice}</div>
                    )}
                  </div>

                  {/* Active Policy Alerts */}
                  <div className="sg-card p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-slate-100">
                      Policy Alerts & Catalysts ({report.alerts.length})
                    </div>
                    <div className="space-y-1.5 max-h-[210px] overflow-y-auto pr-1">
                      {report.alerts.map((a) => (
                        <div
                          key={a.id}
                          className="p-2 rounded bg-[#080c0b] border border-[#1d2d28] text-xs space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-100 flex items-center gap-1">
                              {a.severity === "CRITICAL" ? (
                                <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                              ) : a.severity === "WARN" ? (
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                              )}
                              {a.headline}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400">{a.detail}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Live CoinGecko WebSocket Pool Shock Sentinel */}
                  <div className="sg-card p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                        <Radio className={`w-3.5 h-3.5 ${wsConnected ? "text-emerald-400 animate-pulse" : "text-slate-500"}`} />
                        Live WebSocket Liquidity Sentinel
                      </span>
                      <span className="text-[10px] font-mono-num text-slate-500">
                        {report.watchedPoolAddresses.length} pools armed
                      </span>
                    </div>
                    <div className="space-y-1 max-h-[160px] overflow-y-auto font-mono-num text-[11px]">
                      {shocks.length === 0 ? (
                        <div className="text-slate-500 py-4 text-center">
                          Streaming OnchainPoolStats & whale trades from wss://stream.coingecko.com/v1…
                        </div>
                      ) : (
                        shocks.map((s, idx) => (
                          <div key={idx} className="p-1.5 rounded bg-[#080c0b] border border-[#1a2824] flex items-start justify-between gap-2">
                            <span
                              className={
                                s.severity === "CRITICAL"
                                  ? "text-rose-300"
                                  : s.severity === "WARN"
                                    ? "text-amber-300"
                                    : "text-slate-300"
                              }
                            >
                              {s.message}
                            </span>
                            <span className="text-[10px] text-slate-500 shrink-0">
                              {shortAddr(s.poolAddress || "")}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Top Vault Holdings Breakdown */}
                  <div className="sg-card p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-slate-100">
                      Top Priced Solana Holdings ({report.holdings.length})
                    </div>
                    <div className="overflow-x-auto max-h-[220px] overflow-y-auto">
                      <table className="w-full text-[11px] font-mono-num">
                        <thead className="text-[10px] uppercase text-slate-500 border-b border-[#1d2d28]">
                          <tr>
                            <th className="py-1 text-left">Asset</th>
                            <th className="py-1 text-right">Value</th>
                            <th className="py-1 text-right">Weight</th>
                            <th className="py-1 text-right">DEX Depth</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#15221e]">
                          {report.holdings.slice(0, 8).map((h) => (
                            <tr key={h.mint}>
                              <td className="py-1.5 text-slate-200 font-semibold">
                                {h.symbol}
                                {h.isRwaXstock && (
                                  <span className="ml-1 text-[9px] text-amber-300">RWA</span>
                                )}
                              </td>
                              <td className="py-1.5 text-right text-slate-200">{fmtUsd(h.valueUsd, true)}</td>
                              <td
                                className={`py-1.5 text-right ${
                                  !h.isStablecoin && h.weightPct > (report.policy?.maxSingleAssetPct ?? maxSingleAssetPct)
                                    ? "text-rose-400 font-bold"
                                    : "text-slate-400"
                                }`}
                              >
                                {h.weightPct.toFixed(1)}%
                              </td>
                              <td className="py-1.5 text-right text-slate-400">
                                {h.topPoolReserveUsd > 0 ? fmtUsd(h.topPoolReserveUsd, true) : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: AUTONOMOUS NEW-POOL RISK SCOUT */}
        {view === "scout" && (
          <div className="sg-card overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1d2d28] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Autonomous New-Pool Risk Scout (Solana Pools &lt; 72h Old)
                </h2>
                <p className="text-xs text-slate-400">
                  Screens fresh CoinGecko Megafilter launches against thin-liquidity, low liquidity-to-FDV, and zero-sell honeypot rules
                </p>
              </div>
              <span className="text-[11px] font-mono-num text-teal-300">/onchain/pools/megafilter</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono-num">
                <thead className="bg-[#080c0b] text-[10px] uppercase text-slate-500 border-b border-[#1d2d28]">
                  <tr>
                    <th className="px-3 py-2">Pool</th>
                    <th className="px-3 py-2">DEX</th>
                    <th className="px-3 py-2 text-right">Age</th>
                    <th className="px-3 py-2 text-right">Reserve</th>
                    <th className="px-3 py-2 text-right">24h Vol</th>
                    <th className="px-3 py-2 text-right">Liq/FDV</th>
                    <th className="px-3 py-2">Agent Rating</th>
                    <th className="px-3 py-2">Triggered Risk Rules</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#15221e]">
                  {scoutPools.map((p) => (
                    <tr key={p.poolAddress} className="hover:bg-[#131e1b]/50">
                      <td className="px-3 py-2 font-semibold text-slate-100">{p.poolName}</td>
                      <td className="px-3 py-2 uppercase text-slate-400">{p.dex}</td>
                      <td className="px-3 py-2 text-right text-slate-300">{p.ageHours.toFixed(1)}h</td>
                      <td className="px-3 py-2 text-right text-slate-200">{fmtUsd(p.reserveUsd, true)}</td>
                      <td className="px-3 py-2 text-right text-slate-300">{fmtUsd(p.volume24hUsd, true)}</td>
                      <td className="px-3 py-2 text-right text-slate-400">{p.liqToFdvPct.toFixed(1)}%</td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            p.riskRating === "SAFE_WATCHLIST"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : p.riskRating === "CAUTION"
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-rose-500/20 text-rose-300"
                          }`}
                        >
                          {p.riskRating}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-400">
                        {p.flags.length ? p.flags.join(" · ") : "Passed all launch safety checks"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: PERSISTENT AUTONOMOUS AUDIT LOG */}
        {view === "history" && (
          <div className="sg-card overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1d2d28] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">
                Autonomous Agent Audit History (CLI Daemon + Web Mission Control)
              </h2>
              <span className="text-xs font-mono-num text-slate-400">{runHistory.length} logged runs</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono-num">
                <thead className="bg-[#080c0b] text-[10px] uppercase text-slate-500 border-b border-[#1d2d28]">
                  <tr>
                    <th className="px-3 py-2">Run ID</th>
                    <th className="px-3 py-2">Trigger</th>
                    <th className="px-3 py-2">Timestamp (UTC)</th>
                    <th className="px-3 py-2">Vault</th>
                    <th className="px-3 py-2 text-right">NAV</th>
                    <th className="px-3 py-2 text-right">Grounded</th>
                    <th className="px-3 py-2">Verdict</th>
                    <th className="px-3 py-2">Drafted Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#15221e]">
                  {runHistory.map((r) => (
                    <tr key={`${r.runId}-${r.timestamp}`} className="hover:bg-[#131e1b]/50">
                      <td className="px-3 py-2 text-teal-300 font-semibold">{r.runId}</td>
                      <td className="px-3 py-2 text-slate-400">{r.trigger}</td>
                      <td className="px-3 py-2 text-slate-400">{r.timestamp.replace("T", " ").slice(0, 19)}</td>
                      <td className="px-3 py-2 text-slate-300">{shortAddr(r.vaultAddress)}</td>
                      <td className="px-3 py-2 text-right text-slate-100">{fmtUsd(r.totalValueUsd, true)}</td>
                      <td className="px-3 py-2 text-right text-emerald-400">{r.groundedScorePct.toFixed(0)}%</td>
                      <td className="px-3 py-2 text-amber-300">{r.overallStatus}</td>
                      <td className="px-3 py-2 text-slate-200">{r.proposalAction}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: STANDALONE MCP SERVER & 24/7 HEADLESS DAEMON */}
        {view === "mcp" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="sg-card p-4 space-y-3">
              <h2 className="text-sm font-semibold text-slate-100">
                1. SquadGuard MCP Server (Claude Code / Cursor / Solana Agent Kit)
              </h2>
              <p className="text-xs text-slate-400">
                Exposes 4 cryptographically grounded Solana × CoinGecko tools over stdio JSON-RPC 2.0 so external AI coding and trading agents can run treasury audits and Jupiter-vs-CoinGecko swap price checks without hallucinating numbers.
              </p>
              <pre className="p-3 rounded bg-[#080c0b] border border-[#1d2d28] text-[11px] font-mono-num text-teal-200 overflow-x-auto">{`# Start standalone MCP server
pnpm mcp

# Claude Code / Cursor MCP config
{
  "mcpServers": {
    "squadguard": {
      "command": "pnpm",
      "args": ["mcp"],
      "cwd": "/path/to/squadguard"
    }
  }
}`}</pre>
              <div className="rounded-lg bg-[#080d0c] border border-teal-500/30 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-mono-num text-teal-300 font-semibold">
                    Live Remote Streamable HTTP MCP Endpoint: POST /api/mcp (JSON-RPC 2.0)
                  </div>
                  <button
                    onClick={runLiveMcpProbe}
                    disabled={mcpLoading}
                    className="px-3 py-1 rounded bg-teal-600 hover:bg-teal-500 text-white text-xs font-mono-num font-semibold"
                  >
                    {mcpLoading ? "Calling /api/mcp…" : "Test Live MCP tools/list & PDA Call"}
                  </button>
                </div>
                {mcpProbe && (
                  <pre className="p-2.5 rounded bg-black/50 border border-[#1d2d28] text-[11px] font-mono-num text-emerald-300 overflow-x-auto">
                    {mcpProbe}
                  </pre>
                )}
              </div>

              <div className="space-y-1 text-xs font-mono-num text-slate-300">
                <div>• HTTP /api/mcp: audit_solana_treasury · verify_claim_grounding · derive_squads_v4_pda · inspect_squads_v4_multisig</div>
                <div>• Stdio MCP: squadguard_audit_treasury — 6-policy Solana multisig audit + Squads v4 draft</div>
                <div>• squadguard_price_check_swap — Jupiter Swap v1 vs CoinGecko market guard</div>
                <div>• squadguard_scout_new_pools — Megafilter new-pool launch risk classifier</div>
                <div>• squadguard_ask_grounded — Zero-hallucination receipt-verified vault Q&amp;A</div>
              </div>
            </div>

            <div className="sg-card p-4 space-y-3">
              <h2 className="text-sm font-semibold text-slate-100">
                2. Standalone 24/7 Autonomous Headless CLI Daemon
              </h2>
              <p className="text-xs text-slate-400">
                Runs completely unattended on a server or cron job, polling monitored Solana Squads vaults every N seconds, verifying 100% of numeric claims against SHA-256 CoinGecko receipts, appending to the audit log, and optionally firing Telegram alerts on critical policy breaches.
              </p>
              <pre className="p-3 rounded bg-[#080c0b] border border-[#1d2d28] text-[11px] font-mono-num text-teal-200 overflow-x-auto">{`# Single unattended audit cycle across configured vaults
pnpm agent:run

# Audit one specific Solana multisig vault
pnpm agent:run -- --vault 2AQdpHJ2JpcEgPiATUXjQxA8QmafFegfQwSLWSprPicm

# Continuous 24/7 autonomous daemon loop
AGENT_POLL_SECONDS=300 pnpm agent:daemon`}</pre>
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[#1d2d28] bg-[#080c0b] py-3 px-4">
        <div className="max-w-[1480px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] font-mono-num text-slate-500">
          <div className="flex items-center gap-3">
            <a
              href="https://www.coingecko.com/en/api"
              target="_blank"
              rel="noreferrer"
              className="text-teal-400 hover:text-teal-300 font-semibold"
            >
              Data by CoinGecko API
            </a>
            <span>·</span>
            <span>Squads Protocol v4 · Jupiter Swap v1 · Solana Mainnet RPC</span>
          </div>
          <div>
            Autonomous risk telemetry & governance drafting — every number cryptographically bound to SHA-256 receipts.
          </div>
        </div>
      </footer>

      <ReceiptModal receipt={activeReceipt} onClose={() => setActiveReceipt(null)} />
    </div>
  );
}
