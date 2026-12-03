# SquadGuard — Autonomous Solana Multisig Treasury Guardian & Cryptographically Grounded AI Agent

**Live Production Mission Control:** https://squadguard.213-182-213-210.sslip.io  
**Demo Video (1m 58s):** https://www.loom.com/share/ba58751a51c847a8af14e0c4a8bf0145  
**Track:** Long Tail Hackathon — AI Agents (Solana × CoinGecko API)  
**Data Attribution:** Data by [CoinGecko API](https://www.coingecko.com/en/api)

SquadGuard is an autonomous Solana treasury monitoring, policy enforcement, and Squads v4 proposal-drafting agent built from scratch for the CoinGecko × Superteam Long Tail Hackathon (Dec 1–15, 2026). Every figure emitted by the agent is mathematically verified against **SHA-256 CoinGecko & Jupiter Tool-Call Receipts** by a deterministic **Zero-Hallucination Claim Verifier** before any memo or multisig action reaches human signers.

SquadGuard runs in three composable modes:
1. **3-Pane Web Mission Control** (`pnpm dev` / live HTTPS)
2. **Standalone 24/7 Headless CLI Daemon** (`pnpm agent:run` / `pnpm agent:daemon`)
3. **Standalone Stdio MCP Server** (`pnpm mcp` — 4 grounded Solana × CoinGecko tools for Claude Code, Cursor, and Solana Agent Kit)

---

## Live Screenshots

### 1. Autonomous 3-Pane Treasury Guardian & Zero-Hallucination Scoreboard
Runs a deterministic 6-phase loop (`OBSERVE` → `ENRICH` → `EVALUATE` → `PRICE_GUARD` → `SYNTHESIZE` → `VERIFY`) on any Solana wallet or Squads v4 multisig vault, evaluating 6 risk policies (concentration drift, stablecoin depeg, RWA/xStock basis drift, exit liquidity coverage, SPL authority/holder concentration, and breaking CoinGecko News/AI Insights catalysts) and drafting TWAP rebalance tranches protected by live Jupiter Swap v1 price checks.

![SquadGuard Mission Control](docs/screenshots/01-mission-control.png)

### 2. Cryptographically Verified Grounded Q&A & SHA-256 Receipt Inspector
Every numeric claim (`$USD`, `%`, `bps`) in agent memos and interactive Q&A answers is scanned by `verifyGroundedClaims()` (`src/lib/agent/verifier.ts`) against raw CoinGecko/Jupiter JSON pointers and SHA-256 payload hashes. Click any `[CG-R#]` or `[JUP-R#]` chip to inspect the exact API call, latency, payload SHA-256 hash, and docs link. Any invented number is flagged immediately as `UNGROUNDED_HALLUCINATION`.

![SquadGuard Grounded Q&A](docs/screenshots/02-grounded-qa.png)

### 3. Autonomous New-Pool Risk Scout
Monitors newly created Solana DEX pools (`< 72h`) via CoinGecko's `/onchain/pools/megafilter` (`sort=pool_created_at_desc`), classifying thin reserves, low liquidity-to-FDV ratios, and zero-sell honeypot traps into `SAFE_WATCHLIST`, `CAUTION`, and `HIGH_RISK`.

![New-Pool Risk Scout](docs/screenshots/03-new-pool-scout.png)

---

## How CoinGecko API Is Used

All CoinGecko calls execute server-side via `src/lib/coingecko/client.ts` (`ReceiptLedger`), which hashes every raw JSON payload (`SHA-256`) and indexes exact numeric JSON pointers for downstream claim verification.

| Agent Capability | CoinGecko Endpoint / Stream | Role in SquadGuard |
| :--- | :--- | :--- |
| Vault NAV & Holdings | `GET /onchain/wallets/{address}/balances?networks=solana` | Live Solana portfolio NAV, token prices, and balances |
| Exit Liquidity Coverage | `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Batch Solana DEX pool depth (`total_reserve_in_usd`) to detect exit traps |
| SPL Security & Concentration | `GET /onchain/networks/solana/tokens/{mint}/info` & `/top_holders` | GT Score, mint/freeze authorities, and non-LP top-10 holder concentration |
| Tokenized Equities / RWAs | `GET /rwas/issuers/xstocks-ecosystem` & `/coins/markets?category=xstocks-ecosystem` | Identifies regulated Solana xStocks (exempting issuer authority) and monitors DEX vs. composite basis |
| Catalyst Correlation | `GET /news` & `GET /insights` | Matches breaking CoinGecko News & AI Insights directly to the vault's held `coingecko_coin_id`s |
| New-Pool Risk Scout | `GET /onchain/pools/megafilter?networks=solana&sort=pool_created_at_desc` | Autonomous screening of newly launched Solana pools |
| Real-Time Shock Sentinel | `WSS wss://stream.coingecko.com/v1` (`OnchainPoolStats G5`, `OnchainTrade G2`) | Live sub-second whale outflow and 5-minute sell-pressure alerts for the vault's top pools |
| Quota Telemetry | `GET /key` | Live Analyst API credit & RPM monitoring |

---

## How Solana Is Used

1. **Squads Protocol v4 Vault PDA Derivation & Proposal Drafting (`src/lib/solana/squads.ts`):** Derives deterministic off-curve Squads v4 Vault PDAs against the official mainnet program ID (`SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`), binds every drafted rebalance proposal to a SHA-256 Evidence Root covering all CoinGecko/Jupiter tool receipts, and exports ready-to-execute Squads v4 JSON bundles and CLI commands.
2. **Jupiter Swap v1 Price-Check Guard (`src/lib/solana/jupiter.ts`):** Before proposing any rebalance swap (`Asset → USDC`), compares Jupiter's live Swap v1 quote (`lite-api.jup.ag/swap/v1/quote`) against CoinGecko's market price in bps and enforces `SAFE_TO_PROPOSE` / `ELEVATED_SLIPPAGE` / `BLOCKED_BAD_QUOTE`.
3. **Solana Wallet Standard & Onchain Governance Memo Attestation (`src/app/api/agent/proposal-tx/route.ts`):** Connects Phantom, Solflare, or Backpack so multisig signers can sign a real Solana Memo transaction (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) recording the proposal ID, grounding score, and SHA-256 evidence root onchain.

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

# 3. Run secret guard, TypeScript check, and adversarial hallucination + policy unit tests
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

## Attribution & Disclaimer

Market data, onchain balances, pool liquidity, security metrics, news, AI insights, and WebSocket telemetry are **Data by CoinGecko API** ([coingecko.com/en/api](https://www.coingecko.com/en/api)). SquadGuard drafts governance risk proposals and quantitative telemetry for review by human multisig signers and is not financial advice.

## 3-Agent Adversarial Risk Committee & Remote HTTP MCP (v2 Upgrade)

- **3-Agent Adversarial Risk Committee (`src/lib/agent/committee.ts`):** Every autonomous treasury audit runs a 3-seat deliberation (`Treasury Allocation Analyst` → `Adversarial Red-Team Critic` → `Deterministic Zero-Hallucination Verifier`) where every numeric claim across all seats is sign- and unit-verified against SHA-256 CoinGecko receipts before approving Squads v4 Vault, Transaction, and Proposal PDAs.
- **Live Remote HTTP JSON-RPC 2.0 MCP Server (`/api/mcp`):** Exposes `audit_solana_treasury`, `verify_claim_grounding`, and `derive_squads_v4_pda` directly over Streamable HTTP JSON-RPC 2.0 for external AI agents alongside the standalone stdio MCP server and 24/7 30-minute headless systemd daemon.
- **8/8 Vitest unit tests** passing (`0` secrets, `0` E2E errors).

![3-Agent Risk Committee & Hallucination Blocker](docs/screenshots/05-committee-and-hallucination.png)
![Live HTTP MCP Server Endpoint](docs/screenshots/06-live-http-mcp.png)

## How CoinGecko API is Used

Every CoinGecko API payload fetched server-side is hashed with SHA-256 into an immutable receipt (`[CG-R#]`), and every numeric claim generated by SquadGuard's agents is sign- and unit-verified against those receipts:
- `/onchain/wallets/{address}/balances?networks=solana` — Reads live Solana multisig vault holdings and USD valuation.
- `/onchain/networks/solana/tokens/{mint}/info`, `/top_holders`, `/pools` — Detects concentration breaches, exit liquidity traps, mint/freeze risks, and RWA basis divergence.
- `/onchain/pools/megafilter` — Powers the new-pool launch risk scout.
- **CoinGecko WebSocket (`wss://stream.coingecko.com/v1` `G2`/`G5`)** — Streams real-time liquidity shock alerts over Server-Sent Events (`/api/stream`).

## How Solana is Used

- **Squads Protocol v4 On-Chain Account Decoder (`/api/squads/inspect`, `src/lib/solana/squads-onchain.ts`):** Calls live Solana Mainnet RPC `getAccountInfo`, decodes real Squads v4 Anchor binary multisig buffers (`threshold`, `timeLock`, `transactionIndex`, `staleTransactionIndex`, `members`), and deterministically derives exact Vault, Next Transaction, and Next Proposal PDAs under `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`.
- **Jupiter Swap v1 Price Guard & Solana Attestation Transactions:** Cross-checks rebalance swap quotes against CoinGecko reference prices and constructs Memo-bound attestation transactions for connected wallets.
- **24/7 Autonomous Daemon & Remote HTTP MCP (`/api/mcp`):** A `systemd` timer executes unattended audits every 30 minutes (200+ continuous logged runs visualized on the live Telemetry Timeline), while external AI agents can call `audit_solana_treasury`, `verify_claim_grounding`, `derive_squads_v4_pda`, and `inspect_squads_v4_multisig` over JSON-RPC 2.0.

*Built from scratch during Long Tail: a CoinGecko API Hackathon on Solana (Dec 1–15, 2026). Data provided by [CoinGecko API](https://www.coingecko.com/en/api).*
