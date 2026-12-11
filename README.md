# SquadGuard — Autonomous Solana Multisig Treasury Guardian & Receipt-Hashed MCP Agent

**Live Production Mission Control:** https://squadguard.94-237-97-125.sslip.io  
**Demo Video (1m 58s):** https://www.loom.com/share/ba58751a51c847a8af14e0c4a8bf0145  
**Track:** Long Tail Hackathon — AI Agents (Solana × CoinGecko API)  
**Data Attribution:** Data by [CoinGecko API](https://www.coingecko.com/en/api)

SquadGuard is an autonomous Solana treasury monitoring, policy enforcement, Squads v4 proposal-drafting, and **numeric-claim verification agent** built from scratch for the CoinGecko × Superteam Long Tail Hackathon (Dec 1–15, 2026).

**Architecture & Transparency:** The core 6-phase treasury loop (`OBSERVE` → `ENRICH` → `EVALUATE` → `PRICE_GUARD` → `SYNTHESIZE` → `VERIFY`) and 3-seat risk committee run as **100% deterministic TypeScript** so treasury thresholds, TWAP sizing, and Squads v4 PDA derivations never depend on stochastic LLM outputs. External LLM agents (Claude Code, Cursor, Solana Agent Kit) connect via SquadGuard's **Streamable HTTP JSON-RPC 2.0 MCP server (`/api/mcp`)** or **stdio MCP (`pnpm mcp`)**, invoke live treasury audits, and pass any LLM-drafted narrative through `verify_claim_grounding` to verify sign- and unit-accurate numeric consistency against SHA-256 hashed CoinGecko/Jupiter receipts (`[CG-R#]`, `[JUP-R#]`). Note: SHA-256 hashes provide local payload integrity and provenance tracking, not a third-party cryptographic attestation; when `verify_claim_grounding` is called standalone over MCP, it checks numeric consistency against the caller-supplied reference NAV and explicitly reports `verificationScope`.

SquadGuard runs in three composable modes:
1. **3-Pane Web Mission Control** (`pnpm dev` / live HTTPS)
2. **Standalone 24/7 Headless CLI Daemon** (`pnpm agent:run` / `pnpm agent:daemon`, running every 30 minutes via `systemd` timer with atomic temp-file writes and persistent lifetime run counter)
3. **Remote HTTP MCP (`/api/mcp`) & Standalone Stdio MCP Server (`pnpm mcp`)** (rate-limited Streamable HTTP JSON-RPC 2.0 with spec-compliant HTTP `202` notification handling)

---

## Live Screenshots

### 1. Autonomous 3-Pane Treasury Guardian & Grounding Scoreboard
Runs the 6-phase loop on any Solana wallet or Squads v4 multisig vault, evaluating 6 risk policies (concentration drift, stablecoin depeg, RWA/xStock basis drift, exit liquidity coverage, SPL authority/holder concentration, and breaking CoinGecko News/AI Insights catalysts) and drafting human-reviewable TWAP rebalance proposals protected by live Jupiter Swap v1 price checks.

![SquadGuard Mission Control](docs/screenshots/01-mission-control.png)

### 2. Receipt-Hashed Grounded Q&A & SHA-256 Receipt Inspector
Every numeric claim (`$USD`, `%`, `bps`) in agent memos and Q&A summaries is scanned by `verifyGroundedClaims()` (`src/lib/agent/verifier.ts`) against raw CoinGecko/Jupiter JSON pointers and SHA-256 payload hashes. Click any `[CG-R#]` or `[JUP-R#]` chip to inspect the exact API call, latency, payload SHA-256 hash, and docs link. Unmatched or sign-flipped numbers are flagged immediately as `UNGROUNDED_HALLUCINATION`.

![SquadGuard Grounded Q&A](docs/screenshots/02-grounded-qa.png)

### 3. Autonomous New-Pool Risk Scout
Monitors newly created Solana DEX pools (`< 72h`) via CoinGecko's `/onchain/pools/megafilter` (`sort=pool_created_at_desc`), classifying thin reserves, low liquidity-to-FDV ratios, and zero-sell honeypot traps into `SAFE_WATCHLIST`, `CAUTION`, and `HIGH_RISK`.

![New-Pool Risk Scout](docs/screenshots/03-new-pool-scout.png)

### 4. 3-Seat Adversarial Risk Committee & Remote HTTP MCP Server (`/api/mcp`)
Every autonomous treasury audit runs a deterministic 3-seat deliberation (`Treasury Allocation Analyst` → `Adversarial Red-Team Critic` → `Deterministic Claim Verifier`) before assembling human-reviewable Squads v4 Vault, Transaction, and Proposal PDAs. External LLM agents connect over HTTP JSON-RPC 2.0 (`/api/mcp`) to call `audit_solana_treasury`, `verify_claim_grounding`, `derive_squads_v4_pda`, and `inspect_squads_v4_multisig`.

![3-Agent Risk Committee & Hallucination Blocker](docs/screenshots/05-committee-and-hallucination.png)
![Live HTTP MCP Server Endpoint](docs/screenshots/06-live-http-mcp.png)

---

## How CoinGecko API is Used

Every CoinGecko API payload fetched server-side is SHA-256 hashed into an inspectable local receipt (`[CG-R#]`) and verified before surfacing numbers to signers:
- `/onchain/wallets/{address}/balances?networks=solana` — Reads live Solana multisig vault holdings and USD valuation.
- `/onchain/networks/solana/tokens/{mint}/info`, `/top_holders`, `/pools` — Detects concentration breaches, exit liquidity traps, mint/freeze risks, and RWA basis divergence.
- `/onchain/pools/megafilter` — Powers the new-pool launch risk scout.
- **CoinGecko WebSocket (`wss://stream.coingecko.com/v1` `G2`/`G5`)** — Streams real-time liquidity shock alerts over Server-Sent Events (`/api/stream`).

## How Solana is Used

- **Squads Protocol v4 On-Chain Account Decoder (`/api/squads/inspect`, `src/lib/solana/squads-onchain.ts`):** Calls live Solana Mainnet RPC `getAccountInfo` with multi-RPC failover, decodes real Squads v4 Anchor binary multisig buffers (`threshold`, `timeLock`, `transactionIndex`, `staleTransactionIndex`, `members`), and deterministically derives exact Vault, Next Transaction, and Next Proposal PDAs under `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`. Proposals remain strictly human-reviewable drafts until approved by multisig signers.
- **Jupiter Swap v1 Price Guard & Solana Memo Attestation:** Cross-checks rebalance swap quotes against CoinGecko reference prices and constructs Memo-bound attestation transactions for connected wallets.
- **24/7 Autonomous Daemon & Remote HTTP MCP (`/api/mcp`):** A `systemd` timer executes unattended audits every 30 minutes with atomic temp-file + rename persistence and a monotonic lifetime run counter.

---

## Running Locally, Headless Daemon & MCP Server

```bash
# 1. Clone and install
git clone https://github.com/mevlanayalcin/squadguard.git
cd squadguard
pnpm install

# 2. Configure environment (never commit .env.local)
cp .env.example .env.local
# Add COINGECKO_API_KEY=<your_coingecko_pro_or_analyst_key> in .env.local

# 3. Run secret guard, TypeScript check, and unit tests
pnpm verify:secrets
pnpm typecheck
pnpm test

# 4. Run web mission control (http://localhost:3101)
pnpm dev

# 5. Run standalone unattended CLI daemon (single cycle or 24/7 loop)
pnpm agent:run
AGENT_POLL_SECONDS=300 pnpm agent:daemon

# 6. Run standalone stdio MCP server (for Claude Code, Cursor, Solana Agent Kit)
pnpm mcp
```

---

## Security, Boilerplate Disclosure & Attribution

- `COINGECKO_API_KEY` runs strictly server-side; public `/api/health` redacts API quota counters and vault NAV summaries, and `/api/mcp` enforces per-IP sliding-window rate limits on `audit_solana_treasury`.
- *Shared boilerplate disclosure:* Built as an independent AI Agents entry for the Long Tail Hackathon; shares only lightweight Next.js/Tailwind/Wallet-Standard/secret-scan scaffolding with the author's other independent track repos.
- Market data, onchain balances, pool liquidity, security metrics, news, AI insights, and WebSocket telemetry are **Data by CoinGecko API** ([coingecko.com/en/api](https://www.coingecko.com/en/api)). SquadGuard drafts governance risk proposals and quantitative telemetry for review by human multisig signers and is not financial advice.

## License

MIT — Built from scratch during Long Tail: a CoinGecko API Hackathon on Solana (Dec 1–15, 2026).
