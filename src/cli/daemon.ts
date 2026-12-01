import fs from "node:fs";
import path from "node:path";
import { runAutonomousTreasuryAudit } from "../lib/agent/engine";
import { VERIFIED_SOLANA_VAULTS } from "../lib/solana/vaults";

// Load .env.local automatically when invoked via tsx CLI
const envPath = path.join(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const [k, ...rest] = trimmed.split("=");
    if (!process.env[k]) process.env[k] = rest.join("=");
  }
}

async function runCycle(vaults: string[]) {
  for (const vault of vaults) {
    const started = new Date().toISOString();
    try {
      const report = await runAutonomousTreasuryAudit({ vaultAddress: vault, trigger: "DAEMON_CRON" });
      console.log(
        JSON.stringify({
          ts: started,
          runId: report.runId,
          vault,
          navUsd: Math.round(report.totalValueUsd),
          status: report.overallStatus,
          riskScore: report.riskScore,
          groundedPct: report.verification.groundedScorePct,
          inventedClaims: report.verification.ungroundedCount,
          proposalAction: report.proposal.actionType,
          receipts: report.receipts.length,
        })
      );

      // Optional Telegram alert if configured and action required
      const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
      const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
      if (botToken && chatId && report.overallStatus === "ACTION_REQUIRED") {
        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: `[SquadGuard ${report.runId}] ${report.proposal.title}\nNAV: $${Math.round(report.totalValueUsd).toLocaleString()} | Grounded: ${report.verification.groundedScorePct.toFixed(0)}%\nSHA-256 Root: ${report.proposal.evidenceRootSha256}`,
          }),
        }).catch(() => {});
      }
    } catch (err) {
      console.error(`[SquadGuard Daemon] vault=${vault} error:`, err instanceof Error ? err.message : err);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const once = args.includes("--once");
  const vaultIdx = args.indexOf("--vault");
  const vaults =
    vaultIdx !== -1 && args[vaultIdx + 1]
      ? [args[vaultIdx + 1]]
      : VERIFIED_SOLANA_VAULTS.map((v) => v.address);

  await runCycle(vaults);
  if (once) return;

  const pollSec = Math.max(60, Number(process.env.AGENT_POLL_SECONDS ?? 300) || 300);
  console.log(`[SquadGuard Daemon] Autonomous loop active every ${pollSec}s for ${vaults.length} Solana vault(s).`);
  setInterval(() => {
    runCycle(vaults).catch(() => {});
  }, pollSec * 1000);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
