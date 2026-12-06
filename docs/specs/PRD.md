# PolyStrip: Product Requirements Document (PRD)

> **Scope Note (Dec 5, 2026):** PolyStrip follows a two-stage rollout for the ETHGlobal Agentic Markets submission and finalist workshop:
> 1. **Local Verification & Stress Harness (Polygon Mainnet Anvil Fork, `Chain ID 31337`):** All contracts, agents, UI flows, and Beat 3 counterfactual stress tests (45% flash crash and forced `[1, 1]` 50/50 split) are built and verified locally on a pinned Polygon Mainnet fork (`block 98,393,649`) first.
> 2. **Live Production Deployment (Polygon Mainnet, `Chain ID 137`):** Once local verification passes, the protocol deploys live to Polygon Mainnet (`Chain ID 137`) with verified PolygonScan contracts, a hosted web frontend, and real agent transactions against live unresolved Polymarket V1 CTF (`0x4D97...`), `UmaCtfAdapter` (`0x6507...`), UMA `OptimisticOracleV3` (`0x5953...`), `USDC.e` (`0x2791...`), and Uniswap v4 `PoolManager` (`0x6736...`).
>
> The Uniswap v4 `UtilizationFeeHook` and standalone `sPolyUSDC / USDC.e` secondary exit pool are promoted into the core deployment (not stretch-only). **[IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md)** tracks the completed local fork build (Phases 1 to 6) and the live Polygon Mainnet deployment checklist (Phase 7).

- **Target Event:** ETHGlobal Agentic Markets (async online hackathon; hacking runs Thu Dec 3, 12:00 pm EST to Sun Dec 6, 12:00 pm EST, a 72-hour build; live finalist judging Mon Dec 7; closing Dec 10, 2026)
- **Primary Objective:** ETHGlobal Top 10 Finalist (pure engineering depth, novel mechanism, verifiable live Polygon Mainnet PolygonScan transactions; zero forced sponsor bloat)
- **Target Network:** **Hybrid Real Polygon Mainnet (`Chain ID 137`) + Counterfactual Anvil Fork Stress Harness**
  - **Real Polygon Mainnet:** Verified core contracts (`USDC.e` collateral), live agent slashing (`FastChallengeArbitrator` sandbox), `10-share` real Polymarket V1 CTF stripping, gasless `IntentUnwind`, and real next-day `UmaCtfAdapter` resolution + `settleEdge()` on PolygonScan.
  - **Counterfactual Anvil Polygon Fork:** Used strictly for stress tests you cannot force on mainnet (45% flash-crash liquidating a 2x Gondor/Morpho loan vs 7.2x PolyStrip surviving, plus forced `[1, 1]` 50/50 split resolution and full `UmaOov3Arbitrator` fork tests).
- **Sponsor Track Policy (Strict `$0` Prize Test):**
  - **Dropped completely:** Hedera, Tachi, and ENSv2 (all fail the `$0` prize test for a Polygon-native Polymarket protocol).
  - **Uniswap v4 (`$3,000` Build with Uniswap):** Rejected inside `PolyStripVault.strip()` because per-edge pools fragment liquidity, standard v4 pools suffer deterministic pull-to-par theta LVR, and `TranchedCreditVault` already executes zero-LVR atomic advances cleanly. Kept strictly as an optional stretch goal after milestone M5: a standalone `sPolyUSDC / USDC.e` secondary exit pool on Polygon `PoolManager` (`0x67366782805870060151383f4bbff9dab53e5cd6`) plus mandatory `FEEDBACK.md`, only if core Mainnet flows are 100% green by M5 (Section 8).

---

## 1. Executive Summary

**PolyStrip** is a permissionless cash-stripping protocol deployed on **Polygon Mainnet** on top of real Polymarket V1 ERC-1155 Conditional Tokens (`USDC.e` collateral), curated and policed by a live adversarial market of autonomous AI agents.

When two Polymarket V1 markets satisfy a logical implication (`A => B`, meaning state `A = YES, B = NO` is impossible), holding `1 YES(B) + 1 NO(A)` guarantees at least `$1.00 USDC.e` payout across every valid binary outcome. PolyStrip wraps existing Polymarket ERC-1155 shares with zero permission from Polymarket and strips them into two claims:

- **`pFloor`:** Senior `$1.00` zero-coupon principal claim redeemed from Polymarket's locked payout at settlement, held internally by `TranchedCreditVault`.
- **`pSpread`:** Standard ERC-20 junior claim paying `max(0, realizedPayout - $1.00)` (the pure `B AND NOT A` range payoff).

A **Tranched Credit Vault** (`85% to 90%` passive Senior `sPolyUSDC` savers backed by a `10% to 15%` idle `USDC.e` liquidity buffer, plus `10% to 15%` Junior `jPolyUSDC` Curator stake) buys `pFloor` atomically inside `strip()` at a deterministic maturity discount (for example, `$0.99`). In the illustrative example used across this document, a trader holding a `$1.15` ETH range position (`YES(ETH > $1,600)` at `$0.60` plus `NO(ETH > $1,800)` at `$0.55`) immediately recovers `$0.99 USDC.e`, dropping net capital at risk from `$1.15` to **`$0.16` (7.2x capital efficiency)** with **zero mark-to-market liquidation risk**. On the live December 4 ladder (kickoff snapshot, ETH near `$1,522`), the comparable `$1,600 to $1,700` range costs `$1.167` and strips down to `$0.170` (6.9x). Section 2.1 gives the live table.

Because Polymarket V1 stores resolution rules as unstructured English `ancillaryData` rather than structured onchain fields, a two-sided market of profit-seeking AI agents (**Discovery Curator Agents** versus **Adversarial Hunter Agents**) continuously discovers valid `A => B` edges, audits fine print during a mandatory `$0`-cap warmup window, and settles rule disputes ex-ante via a pluggable `IRuleArbitrator` (`UmaOov3Arbitrator` in production, `FastChallengeArbitrator` in our capped Mainnet demo sandbox). Algorithmic **Exit Solver Agents** fill gasless EIP-712 `IntentUnwind` orders so leveraged `pSpread` holders can exit early despite Polymarket's `onlyOperator` CLOB restriction.

---

## 2. Problem Statement, Research Grounding, and Competitive Positioning

### 2.1 The Concrete Capital Trap
Prediction markets lock 100% notional collateral per claim by default. Take an illustrative ETH ladder where betting that ETH finishes between `$1,600` and `$1,800` requires buying:

- `1 YES(ETH > $1,600)` at `$0.60`
- `1 NO(ETH > $1,800)` at `$0.55`
- **Total locked cash:** `$1.15` to win at most `$2.00` (`$0.85` profit, `73.9%` max ROI).

Because `ETH > $1,800 => ETH > $1,600` on the same settlement timestamp and source, `$1.00` of that `$1.15` is guaranteed principal across every valid outcome. Today, that `$1.00` sits trapped until resolution. Stripping the `$1.00` floor cuts net trader cost to `$0.16`, turning a `$100` bet from `$182` max single-leg payout (`1.82x`) into **`$625` (`6.25x`)** when the target range hits.

**The general formula.** Let `c = ask(YES_B) + ask(NO_A)` be the pair cost and `a` the advance per share from Section 3.4. Then:

- Net cost after stripping is `n = c - a`.
- Capital efficiency is `c / n`.
- Payout multiple when the range hits is `1 / n`, because one `pSpread` pays `$1.00`.

The market prices the pair at roughly `$1.00` plus the probability that the range hits. So the efficiency is high for narrow or unlikely ranges and lower for ranges that contain the current price. The `7.2x` headline is one point on that curve, not a constant.

**Live check (Gamma API kickoff snapshot, ETH spot `$1,522`).** The table uses the event "Ethereum above ___ on December 4?" (11 strikes, `version: "v1"`, `negRisk: false`). `ask(NO_A)` equals `1 - bid(YES_A)`, because Polymarket mirrors the two sides of one book. The advance is `$0.9967` per share (3-day horizon, `10%` APY, `25 bps`).

| Range (`K_B` to `K_A`) | `ask(YES_B)` | `ask(NO_A)` | Pair cost `c` | Net cost `n` | Efficiency `c / n` | Payout multiple `1 / n` |
| --- | --- | --- | --- | --- | --- | --- |
| `$1,300 to $1,400` | `0.972` | `0.137` | `$1.109` | `$0.112` | `9.9x` | `8.9x` |
| `$1,400 to $1,500` | `0.869` | `0.430` | `$1.299` | `$0.302` | `4.3x` | `3.3x` |
| `$1,500 to $1,600` (contains spot) | `0.588` | `0.810` | `$1.398` | `$0.401` | `3.5x` | `2.5x` |
| `$1,500 to $1,700` | `0.588` | `0.967` | `$1.555` | `$0.558` | `2.8x` | `1.8x` |
| `$1,600 to $1,700` | `0.200` | `0.967` | `$1.167` | `$0.170` | `6.9x` | `5.9x` |
| `$1,600 to $1,800` | `0.200` | `0.990` | `$1.190` | `$0.193` | `6.2x` | `5.2x` |
| `$1,700 to $1,800` | `0.054` | `0.990` | `$1.044` | `$0.047` | `22.1x` | `21.1x` |

Live efficiency runs from `2.8x` to `22x` on this one ladder. The illustrative `$0.60` and `$0.55` prices are not live quotes: at the snapshot the ladder implied ETH near `$1,520`, and Coinbase spot read `$1,522.38`. **Requirement:** the UI and the video compute the efficiency from the prices of the pair actually stripped. They never hardcode `7.2x`.

### 2.2 Verified 2026 Industry Evidence
- **Token Engineering Labs, proposed EthCC[10] breakout topic "Leverage & Collateral Efficiency in Prediction Markets" (Krzysztof Paruch):** States that `NegRiskAdapter` gives "roughly 9.5x capital efficiency versus fully separate positions", and lists "a subsumption DAG" as one of three candidate margin primitives. It shows that practitioners treat netting beyond NegRisk as an open problem. EthCC[10] runs April 12 to 15, 2027, so this is an agenda topic and not a talk that has happened. Source: `tokenengineeringlabs.com/events/ethcc10/topics/leverage-collateral-efficiency/`.
- **Hongjian Shi (TUM) and Daojing Zhai (Baruch College, CUNY), "Combinatorial Arbitrage in Prediction Markets", `arXiv:2610.23517` (v1 Oct 16, 2026; figures below are from v4, Oct 25, 2026):** Analyzed about 745,000 Polymarket contracts, 73.22 billion order-book messages, and 229.9 million fills from June 23 to August 3, 2026. They recovered **1.9 million logical relations** across 255,000+ contracts and detected **491,827 combinatorial arbitrage windows**. Version 1 reported 227 million fills and 491,939 windows, before the authors removed six invalid relations. Four findings bear directly on PolyStrip:
  - **Implication is the largest relation type:** 1,017,691 recovered relations, 351,233 after reduction. Its arbitrage trade, "Sell one share of A, buy one of B", is exactly the PolyStrip pair. The paper says "implication" and never "subsumption".
  - **Locked capital is named as the cost:** portfolios outside NegRisk "tie up capital until the latest leg resolves", a median of 7 days for semantically inferred relations. That locked capital is what `strip()` releases.
  - **The returns are thin and fast:** the guaranteed return on committed capital was 2.2% (`$2.50M` on `$113.7M`), and 3.2% at resolution. The median window guaranteed 0.5% and lasted 2.9 to 31 seconds. These are returns on capital, not an average spread.
  - **Two warnings that justify the design:** two frontier auditor models confirmed only 42.7% of the pairs a language model proposed, which is why every edge needs a bonded warmup challenge. Void contracts pay `$0.50` per side, which can break a `$1.00` floor, which is why the Junior Tranche exists. The paper also notes that 82 of 97 invalid windows still settled at a profit, "illustrating why profitable settlement does not validate an ex-ante guarantee". That supports ruling on the rule text before activation and not on the outcome.
- **Saguillo et al., "Unravelling the Probabilistic Forest: Arbitrage in Prediction Markets", `arXiv:2508.03474` (Aug 5, 2025):** Over April 2024 to April 2025, arbitrageurs extracted `$39,587,585` on Polymarket, but only about `$95,157` came from dependent pairs across markets (13 pairs among 46,360 checked). Read honestly, realized cross-market arbitrage has been small. PolyStrip's case rests on releasing locked collateral for people who hold these pairs, not on arbitrage profit.
- **Prior art sweep (local data set of 19,570 ETHGlobal showcase projects through November 2026, of which 461 relate to prediction markets):** No project strips the guaranteed floor of an implication pair, and searches for implication, subsumption and logical-relation wording found nothing relevant. The closest is **Cumulant** (ETHGlobal New York 2026, Finalist), which builds senior, mezzanine and junior tranches over baskets of markets. Its tranching is statistical, not logical, and it runs on its own testnet markets.
- **Live Polymarket Liquidity Verification (Gamma API, kickoff snapshot):** The V1 `"Ethereum above ___ on December 4?"` ladder held **`$373,911` of resting liquidity and `$104,394` of traded volume**. The NegRisk `"Ethereum price on December 4?"` bracket event held `$275,429` and `$17,857`. The ladder is therefore `1.4x` deeper and `5.8x` more traded, and it lets traders build custom multi-hundred-dollar ranges in two legs. Section 2.5 compares the two routes on price.
- **Measured resolution base rates (Polygon logs, blocks `96,665,000` to `98,393,000`, the 30 days ending at block `98,393,000`):**

  | Measure | All markets on adapter `0x65070BE9...` | Daily crypto ladders only (ETH, BTC, SOL, XRP "above" events) |
  | --- | --- | --- |
  | Resolutions counted | `602,234` | `1,320` markets in `120` ladders |
  | Resolved 50/50 (`[1,1]`) | `6,773` (`1.125%`), almost all sports and esports in a 100-question sample | `0` |
  | Disputed (oracle `DisputePrice`) | `372` (`0.062%`) | `0` |
  | Question reset after a dispute | `344` (`0.057%`) | `0` |
  | Flagged, paused or manually resolved | `0` | `0` |
  | Rule clarifications posted onchain (`AncillaryDataUpdated`) | `2,943` on `1,707` questions | `0` |
  | Implication violated inside one ladder (higher strike `YES`, lower strike `NO`) | not applicable | `0` of `120` ladders |
  | Delay from the 17:00 UTC end to onchain resolution | not measured | median `12.5` min, 90th percentile `14.7` min, maximum `50.5` min |

  What the numbers mean for the design:
  - The daily ladders were clean for 30 days, but four assets resolve in the same minute, so this is closer to 30 independent days than to 1,320 independent markets. By the rule of three, zero events in 30 days only bounds the true rate below about 10% per day at 95% confidence. The Junior Tranche stays mandatory.
  - A slow path exists. On three Saturdays (Nov 7, 21 and 28) resolution took 41 to 51 minutes instead of about 12. Dec 5 is a Saturday.
  - Strikes of one ladder resolve in separate transactions. Only 5 of 120 ladders resolved in a single transaction, and twice the first and last strike sat about 35 minutes apart. The vault must handle one leg resolved and the other pending.
  - Clarifications are common on the adapter as a whole (about 98 per day). The Hunter must watch `AncillaryDataUpdated` for every active edge, even though no ladder question received one.
  - No ladder was disputed in the window, so the delay of a disputed ladder is still unmeasured. The `2 day` `disputeBuffer` stays as a conservative default.

### 2.3 Competitive Landscape and Exact Product Wedge

| Protocol / Prior Art | What It Solves | Hard Limitation PolyStrip Beats |
| --- | --- | --- |
| **Polymarket `NegRiskAdapter`** | Free intra-event netting (~9.5x) via `convertPositions()` | Works only on admin-predeclared mutually-exclusive partitions inside one event (`A XOR B`); a multi-bracket range crosses one spread per bracket (Section 2.5); cannot link general `A => B` implications across events. |
| **Polymarket V2 Combos and Collateral Return** | Combines multiple legs into one ERC-1155 conjunction, traded by request for quote; Collateral Return releases `pUSD` from offsetting Combo positions | Each `YES` and `NO` pair is "fully collateralized" with 1 `pUSD`. Collateral Return merges only exactly complementary legs (`Y(A)` with `N(A)`). It does nothing for an implication between two different markets or for two legs held separately. V2 only, `0.05` fee rate, no EOA support. |
| **Gondor (`gondor.fi` on Morpho)** | Lending against Polymarket shares. Beta since December 2025: isolated loans, oracle price is "the minimum of the best bid and a TWAP" | Lends against volatile market prices; caps at **50% LTV (2x leverage)** with a 77% liquidation threshold that falls to 0% over the last 7 days, and **liquidates users on price moves**. In July 2026 Gondor itself called isolated loans structurally flawed because of gap risk and announced a cross-margin v1. Its site still read "Coming soon" at kickoff, so its live status is unconfirmed. |
| **PredMart** | Live leverage on 400+ Polymarket markets: up to 4x, borrowing "up to 80%" of position value | Price-based borrowing, so positions can be liquidated before resolution. |
| **OddsFlow (ETHGlobal Tokyo 2026)** | Shared sDAI balance across unfilled Seer limit orders via 1inch Aqua | Only shares *unfilled* cash; once an order fills, collateral is locked. |
| **Cumulant (ETHGlobal New York 2026, Finalist)** | Senior, mezzanine and junior tranches over baskets of prediction markets | Statistical first-loss tranching on its own testnet markets; no logical floor and no existing Polymarket tokens. |
| **PolyStrip (Ours)** | Permissionless `pFloor`/`pSpread` stripping across live Polymarket V1 implications | **7.2x capital efficiency with zero liquidation risk**, tapping deep V1 cumulative ladders on Polygon Mainnet with adversarial AI rule verification. |

### 2.4 Explicit MVP Scope and Non-Goals
- **MVP Scope (72-Hour Build):** Strictly **`version == "v1"` Polymarket CTF markets** (`USDC.e` collateral, onchain `UmaCtfAdapter` `ancillaryData`). Polymarket V2 (`PositionManager` + `pUSD`, which powers `"Hit Price"` markets and lacks onchain `ancillaryData` preparation events) is deferred post-hackathon via a separate `IPositionAdapter`. Section 2.6 states what the V2 cutover means for this scope.
- **Explicitly Rejected Pitches:**
  - *No intra-event $N$-way mutual exclusion:* `NegRiskAdapter` already does this at 0% borrow cost.
  - *No over-promising long-dated 2.8% combinatorial arb looping:* At a 2.2% guaranteed return on committed capital (3.2% at resolution, `arXiv:2610.23517` v4), a 10% APY borrow discount eats the whole return after about 80 to 117 days. Zero-liquidation range stripping is our core 10x wedge.
  - *No fake cross-venue Kalshi/Novig netting:* Smart contracts cannot seize custodial offchain positions. Stay 100% onchain on Polygon.
  - *No forced sponsor bloat:* Skip Hedera, Tachi, and ENSv2 completely; do not route `strip()` through Uniswap v4.

### 2.5 Honest Comparison with Native Range Brackets
Polymarket lists a second ETH event each day, "Ethereum price on December 4?", with eleven mutually exclusive `$100` brackets on the NegRisk adapter. One bracket `YES` token pays exactly what one `pSpread` on the matching ladder pair pays. A judge will ask why anyone should strip instead of buying the bracket, so this section answers with one same-minute Gamma snapshot taken at kickoff.

| Range | Brackets needed | Cost in brackets (sum of asks) | Cost stripped (`c - a`) | Cheaper route |
| --- | --- | --- | --- | --- |
| `$1,600 to $1,700` | 1 | `$0.150` | `$0.170` | Bracket by `$0.020` |
| `$1,500 to $1,600` | 1 | `$0.390` | `$0.401` | Bracket by `$0.011` |
| `$1,400 to $1,500` | 1 | `$0.347` | `$0.302` | Strip by `$0.045` |
| `$1,300 to $1,400` | 1 | `$0.137` | `$0.112` | Strip by `$0.025` |
| `$1,500 to $1,700` | 2 | `$0.540` | `$0.558` | Bracket by `$0.018` |
| `$1,400 to $1,600` | 2 | `$0.737` | `$0.682` | Strip by `$0.055` |
| `$1,400 to $1,700` | 3 | `$0.887` | `$0.839` | Strip by `$0.048` |
| `$1,300 to $1,700` | 4 | `$1.024` | `$0.942` | Strip by `$0.082` |
| `$1,300 to $1,800` | 5 | `$1.067` | `$0.965` | Strip by `$0.102` |

What the snapshot shows:

- **For one bracket, the result is mixed.** The bracket was cheaper in two of four cases. Stripping crosses two spreads and pays the discount, and a bracket crosses one spread.
- **For three or more brackets, stripping won every time.** A bracket buyer crosses one spread per bracket, and the four-bracket range cost more than `$1.00` for a `$1.00` payout. A stripped pair always crosses two spreads, whatever the width.
- **Depth and activity.** The ladder event held `$373,911` of resting liquidity against `$275,429` for the bracket event (`1.4x`), and had traded `$104,394` against `$17,857` (`5.8x`). For the two legs of the `$1,600 to $1,800` range, the ladder held `$80,247` against `$43,761` in the two matching brackets (`1.8x`).
- **Compare like with like.** Setting two brackets against the whole ladder would make the ladder look several times deeper than it is. Like for like, the ladder is `1.4x` to `1.8x` deeper. Its real edges are tighter spreads on far strikes and `5.8x` the traded volume.

So the product does not rest on "brackets are thin". It rests on three things a bracket cannot do:

1. **Custom and wide ranges** at two spreads instead of many.
2. **Cash release for existing holders.** A market maker or arbitrageur who already holds `YES(B) + NO(A)` gets about `$1.00` per pair back today, with no trade and no spread. Nothing on Polymarket offers this for positions in different markets.
3. **Implications across events.** Pairs such as "wins the title" and "makes the final", or "wins the general election" and "wins the primary", sit in different events. NegRisk nets only inside one event, so no bracket exists for them.

The daily ETH ladder is the demo vehicle because it resolves every day inside the hackathon window. It is not the whole market.

### 2.6 The Protocol V2 Cutover and What It Means
Polymarket is moving new markets off the V1 CTF. This is the largest outside risk to the product, so the PRD states it plainly.

**What is verified.**

- Polymarket's changelog entry of Dec 1, 2026 reads: "New crypto, finance, commodities, and weather markets created from December 1 at 2:00 PM EST use Polymarket Protocol V2." It adds that "Existing CTF markets keep their current contracts" and that integrations "must support both Polymarket Protocol V2 and CTF (V1)".
- Live Gamma data matches. The daily ETH ladders for Dec 3 to Dec 7 are `version: "v1"` on adapter `0x65070BE9...`. The ladders for Dec 8 and Dec 9, and every hourly ladder, are `version: "v2"` with resolver `0x0A0a0A0A8B00C51b7D810501b03F230028C04a87`.
- Both systems are in production. In 1,200 recent Polygon blocks the oracle settled 52 requests from the legacy adapter and 46 from the V2 reporter `0x53703Dd6129d723066b6362510e5aE2fECd48218`.
- V2 positions live in a new ERC-1155 `PositionManager` (`0x006F54F7f9A22e0000CC2AB60031000000ae9fEF`), not in the Gnosis CTF. Collateral is `pUSD` (`0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB`), which wraps `USDC` and `USDC.e` 1:1 through a permissionless onramp and offramp that admins can pause per asset.

**What it means.**

1. **The hackathon is unaffected.** V1 ladders exist through Dec 7, which covers every settlement window in Section 8.
2. **After Dec 7 no new V1 daily crypto ladder is listed.** A V1-only PolyStrip would then serve only V1 markets created before the cutover and categories that have not moved yet.
3. **The design already isolates the change.** Only `IPositionAdapter` touches position tokens. The registry, the tranche vault, the pricing math, the agents and the unwind router do not depend on which ledger holds the legs.
4. **A V2 adapter is the first item after the hackathon.** It must do six things:
   - Hold `PositionManager` token ids and pull them from the trader.
   - Redeem through the V2 `Router`, which pays out `pUSD`.
   - Unwrap `pUSD` to `USDC.e` through the offramp, or run the vault in `pUSD`.
   - Read results from the V2 result store, because `payoutNumerators` on the CTF does not exist for V2 conditions.
   - Work without receiver callbacks, because V2 "protocol mints and unsafe transfers do not invoke ERC-1155 receiver callbacks".
   - Accept new trust assumptions: `PositionManager`, `Router` and `pUSD` are upgradeable, and V2 admins can force a result with `resolveResult`.
5. **The rule-text source for V2 is not yet verified.** V2 questions reach the same Managed Optimistic Oracle through the new reporter, so the rule text should be readable from the oracle request. This PRD has not confirmed that (Appendix A).

**The line for judges.** "We built on V1 because it is what settles this week. Polymarket's own changelog says integrations must support both, and our position adapter is the only module that changes." Open decision OD-11 covers whether to add a read-only V2 proof to the demo.

---

## 3. Mathematical and Economic Specification

### 3.1 Core Algebraic Identity
For two binary V1 prediction markets `A` and `B` satisfying logical implication `A => B` (so `(A = 1, B = 0)` is excluded). In the table, `A` and `B` are the fraction each market pays its `YES` holders: `1` means resolved `YES`, `0` means resolved `NO`, and `0.5` means a 50/50 resolution.

| World State `(A, B)` | `YES(B)` Payout | `NO(A)` Payout | Total Vault Payout `P_realized` | `pFloor` Senior Claim | `pSpread` Junior Claim |
| --- | --- | --- | --- | --- | --- |
| `(0, 0)` | `$0.00` | `$1.00` | `$1.00` | `$1.00` | `$0.00` |
| `(0, 1)` (Target Range) | `$1.00` | `$1.00` | `$2.00` | `$1.00` | `$1.00` |
| `(1, 1)` | `$1.00` | `$0.00` | `$1.00` | `$1.00` | `$0.00` |
| `(0.5, 0.5)` (Both 50/50 split) | `$0.50` | `$0.50` | `$1.00` | `$1.00` | `$0.00` |
| `(0, 0.5)` (Favorable 50/50 split) | `$0.50` | `$1.00` | `$1.50` | `$1.00` | `$0.50` |
| `(0.5, 1)` (Favorable 50/50 split) | `$1.00` | `$0.50` | `$1.50` | `$1.00` | `$0.50` |
| `(1, 0.5)` (Asymmetric 50/50 split) | `$0.50` | `$0.00` | `$0.50` | `$1.00` (`$0.50` covered by `jPolyUSDC`) | `$0.00` |
| `(0.5, 0)` (Asymmetric 50/50 split) | `$0.00` | `$0.50` | `$0.50` | `$1.00` (`$0.50` covered by `jPolyUSDC`) | `$0.00` |
| `(1, 0)` (Invalid edge failure) | `$0.00` | `$0.00` | `$0.00` | `$1.00` (covered by `jPolyUSDC`) | `$0.00` |

The table lists all nine states of `{0, 0.5, 1} x {0, 0.5, 1}`. One identity covers every row: `P_realized - $1.00 = B - A`. So `pSpread` pays `max(0, B - A)` and the Junior Tranche covers `max(0, A - B)`. A shortfall therefore needs market `A` to pay its `YES` side more than market `B` does. A valid edge forbids that for `{0, 1}` outcomes, but a 50/50 resolution on only one leg can still produce it.

### 3.2 Continuous Solidity Payout Formula
Never assume binary `{0, 1}` outcomes on Polymarket. Because `UmaCtfAdapter` resolves ambiguous or canceled markets with `payoutNumerators = [1, 1]` and `payoutDenominator = 2` (`$0.50` each), Solidity computes realized collateral from the onchain payout vector. The formula works on `amount` pairs at once, in 6-decimal units (`1e6` = one share = `$1.00` par):

```text
// Polymarket binary markets: outcome slot 0 = YES (index set 1), slot 1 = NO (index set 2).
yesB = amount * ctf.payoutNumerators(conditionIdB, 0) / ctf.payoutDenominator(conditionIdB)
noA  = amount * ctf.payoutNumerators(conditionIdA, 1) / ctf.payoutDenominator(conditionIdA)

P_realized      = yesB + noA
seniorPayout    = min(amount, P_realized)
juniorShortfall = P_realized < amount ? (amount - P_realized) : 0
spreadPayout    = P_realized > amount ? (P_realized - amount) : 0
```

Rules that make this formula exact:

- **Slot mapping is verified onchain.** For the live market "Will the price of Ethereum be above $1,600 on December 4?", `getPositionId(USDC.e, getCollectionId(0x0, conditionId, 1))` equals Gamma's first `clobTokenIds` entry (the `Yes` token), and index set `2` equals the second entry (the `No` token).
- **Each leg rounds down on its own**, exactly as the CTF does when it pays a holder. An odd `amount` with a 50/50 on both legs therefore leaves a 1-unit (`$0.000001`) shortfall, which the Junior Tranche absorbs. Example: `amount = 10_000_001` gives `P_realized = 10_000_000`.
- **Both conditions must be resolved first.** `settleEdge()` reverts with `NotResolved()` while `payoutDenominator(conditionId) == 0` for either leg.
- **Read the payout vector, never infer it.** The contract reads `payoutNumerators` directly and uses the `USDC.e` balance change from `redeemPositions` only as a cross-check (see Section 5.2, module 1).

Golden values for `amount = 10_000_000` (10 pairs) are in Appendix C, Table C2. `test_PayoutMatrixAllNineStates` asserts every row.

### 3.3 Vault Token Architecture (`sPolyUSDC`, `jPolyUSDC`, `pFloor`, `pSpread`)
To avoid both the `$1.98`-for-`$0.98` 1:1 EdgeBond trap and per-edge AMM liquidity fragmentation, PolyStrip cleanly separates internal floor accounting from liquid LP shares:

- **Senior Passive Savers (`sPolyUSDC` ERC-4626, `85% to 90%` of vault):** Deposit `USDC.e` (`0x2791...`) into `TranchedCreditVault` and mint unified **`sPolyUSDC`** shares across all active edges. Keeping a **`10% to 15%` idle `USDC.e` buffer** gives Senior savers instant zero-slippage withdrawals under normal utilization without complex AMM delta hooks. (Optional stretch after M5: list `sPolyUSDC / USDC.e` in one unified Uniswap v4 pool so Senior savers can still exit even at 100% utilization.)
- **Junior Curators (`jPolyUSDC`, `10% to 15%` of vault):** Funded by AI Underwriter/Curator Agents and higher-yield LPs. Earns an elevated share of stripping and discount fees (`20%` of revenue) and absorbs first-loss shortfalls from rare asymmetric `[1, 1]` 50/50 splits or tail edge failures. Measured over the 30 days ending at block `98,393,000`, `1.1%` of all resolutions on the active adapter were 50/50 (almost all sports and esports), and `0` of `1,320` daily crypto ladder markets were (Section 2.2). Senior `sPolyUSDC` stays 100% whole as long as uncorrelated `[1, 1]` anomalies remain below 20% to 30% of active exposure.
- **Internal `pFloor` Accounting (`6` decimals):** `TranchedCreditVault` holds per-edge `pFloor` claims internally when funding `strip()` atomically, eliminating theta LVR and bucket free-riding bugs.
- **External `pSpread` ERC-20 (`6` decimals):** Minted per `edgeId` directly to the trader, matching Polymarket CTF's `1e6` share precision.

### 3.4 Maturity Pricing, Early Resolution Auto-Sweep, and Dispute Buffer
- **Configurable `disputeBuffer` per Market Class:**
  - **Daily Crypto Markets** (using `ManagedOptimisticOracleV2` with `600s` liveness): `disputeBuffer = 2 days`.
  - **Long-Dated Macro / Political Markets:** `disputeBuffer = 7 days`.
- **Pricing Horizon:** `T_max = max(expectedEnd_A, expectedEnd_B) + disputeBuffer`. The proposer supplies `expectedEnd_A` and `expectedEnd_B` in `proposeEdge()`, because the CTF stores no end date onchain. Hunters can challenge a wrong end date like any other rule mismatch. `strip()` reverts with `EdgeMatured()` once `block.timestamp >= T_max`.
- **Discount Formula (exact integer math, all rounding against the trader):**

  ```text
  dt          = T_max - block.timestamp                                  // seconds
  discount    = mulDivUp(amount, r_annual * dt, 365 days * 1e18)         // r_annual is 1e18-scaled, 10% = 1e17
  feeUsdc     = mulDivUp(amount, feeBps, 10_000)                         // default feeBps = 25
  advanceUsdc = amount - discount - feeUsdc
  ```

  The discount is simple interest on par, not compound interest. The fee is charged on par, not on the advance.
- **Worked Example:** stripping `10` shares (`amount = 10_000_000`) at `10%` APY and `25 bps`:

  | Time left to `T_max` | `discount` | `feeUsdc` | `advanceUsdc` | Shown in UI |
  | --- | --- | --- | --- | --- |
  | `1 day` (`86,400 s`) | `2,740` | `25,000` | `9,972,260` | `$9.9723` |
  | `2 days` (`172,800 s`) | `5,480` | `25,000` | `9,969,520` | `$9.9695` |
  | `3 days` (`259,200 s`) | `8,220` | `25,000` | `9,966,780` | `$9.9668` |

  A daily ETH market stripped 24 hours before its end has `dt = 1 day + 2 day disputeBuffer = 3 days`, so the advance is **`$9.966780 USDC.e`**. At a 2-day horizon it is `$9.969520`, so the horizon and the rounding direction both matter. The advance depends on the exact strip timestamp, so the UI and the video must show the value the contract returns, never a hardcoded number. More vectors are in Appendix C, Table C1.
- **Early Resolution Auto-Sweep:** If Market `A` resolves `NO (0)` or Market `B` resolves `YES (1)` before the other leg settles, anyone can trigger `sweepEarlyResolution()` to redeem the winning leg for `$1.00`, repay `TranchedCreditVault` early at par (boosting `sPolyUSDC` APY), and let `pSpread` holders unwrap 1:1 into the remaining live Polymarket ERC-1155 token. The full rule for the first leg to resolve is:

  | First leg to resolve | That leg pays per pair | What `sweepEarlyResolution()` does |
  | --- | --- | --- |
  | `A` resolves `NO` | `NO(A)` pays `$1.00` | Repays the floor at par. `pSpread` becomes a 1:1 claim on `YES(B)`. |
  | `B` resolves `YES` | `YES(B)` pays `$1.00` | Repays the floor at par. `pSpread` becomes a 1:1 claim on `NO(A)`. |
  | `A` resolves `YES` | `NO(A)` pays `$0.00` | Reverts with `NothingToSweep()`. The floor waits for `B`. |
  | `B` resolves `NO` | `YES(B)` pays `$0.00` | Reverts with `NothingToSweep()`. The floor waits for `A`. |
  | Either leg resolves 50/50 | That leg pays `$0.50` | Redeems the leg and holds `$0.50` against the floor. The other leg stays locked until it resolves. |

  The sweep is needed even for same-day ladder pairs. The strikes of one ladder resolve in separate transactions: the measured gap between the first and last strike was `0.25` minutes at the median and `35.7` minutes at the worst over 120 ladders (Section 2.2). So `settleEdge()` must expect one leg resolved and the other pending.
- **Overdue Dispute Fee:** If a market stays unresolved past `T_max`, a small streaming overdue fee accrues against any future `pSpread` surplus (`P_realized > $1.00`). The fee uses the same rate as the discount: `overdueFee = min(spreadPayout, mulDivUp(amount, r_annual * (settledAt - T_max), 365 days * 1e18))`. It can only come out of the surplus. When `spreadPayout == 0`, the vault charges nothing and simply waits longer for the same `$1.00`.

### 3.5 Vault Accounting and Risk Limits
The earlier sections say what each claim is worth. This section says how `TranchedCreditVault` keeps its books, because these rules decide which tests can pass or fail.

- **Pooled cash, tranche-level books.** Senior and Junior deposits sit in one `USDC.e` pool and both fund advances. The vault tracks `seniorAssets` and `juniorAssets` as separate ledger numbers. A loss lowers `juniorAssets` first and reaches `seniorAssets` only after `juniorAssets` hits zero.
- **Share price rule (cost basis).** `totalAssets()` counts idle `USDC.e` plus outstanding advances at the price the vault paid. Revenue (`discount + feeUsdc`) is booked only when an edge settles or a trader repays through `recombine()`. A `strip()` therefore never moves the `sPolyUSDC` share price, so nobody can profit by depositing just before a large strip. The known gap is the reverse case: a deposit made just before a settlement shares revenue that earlier savers funded. The capped demo accepts that. Production should accrue each edge's revenue linearly from strip time to `T_max` (open decision OD-4).
- **Settlement waterfall for one edge** with par `amount` and cost `advanceUsdc`:
  1. If `juniorShortfall == 0`, the vault receives `amount`. Revenue is `amount - advanceUsdc`. The proposer gets `floor(10%)`, Junior gets `floor(20%)`, and Senior gets the remainder, so no unit is lost to rounding.
  2. If `juniorShortfall > 0`, the vault receives `P_realized`. `juniorAssets` drops by `min(juniorAssets, juniorShortfall)` and any remainder comes out of `seniorAssets`. The proposer and Junior shares of that edge's revenue go to Senior instead (open decision OD-5).
- **Limits checked inside `strip()`.** Each failed check reverts with the named custom error, and each has its own unit test (Section 9.2):

  | Check | Rule | Error |
  | --- | --- | --- |
  | Edge is live | `state == ACTIVE` and `block.timestamp < T_max` | `EdgeNotActive()`, `EdgeMatured()` |
  | Both legs unresolved | `ctf.payoutDenominator(conditionId) == 0` for both legs | `LegAlreadyResolved()` |
  | Minimum size | `amount >= minStrip` (`5e6`, Polymarket's `orderMinSize` of 5 shares) | `BelowMinStrip()` |
  | Per-edge cap | `edge.outstandingPar + amount <= edge.maxCapacityUsdc` | `EdgeCapExceeded()` |
  | Junior coverage | `juniorAssets * 10_000 >= minJuniorBps * (totalOutstandingPar + amount)` | `JuniorCoverageTooLow()` |
  | Idle buffer | `totalOutstandingAdvance + advanceUsdc <= maxUtilizationBps * totalAssets() / 10_000` | `UtilizationTooHigh()` |
  | Slippage | `advanceUsdc >= minUsdcOut` (caller-supplied) | `AdvanceBelowMin()` |

- **Single-edge loss bound.** `activateEdge()` requires `edge.maxCapacityUsdc <= juniorAssets * maxEdgeCapBpsOfJunior / 10_000`. At the production value of `10_000`, one edge that fails completely (`P_realized = 0`) cannot touch Senior capital.
- **Why the Junior Tranche size sets the safety margin.** A Junior Tranche equal to fraction `j` of outstanding par covers a full edge failure (loss `$1.00` per pair) on a share `j` of exposure, and an asymmetric 50/50 (loss `$0.50` per pair) on a share `2j`. So `j = 10%` covers 10% and 20%, and `j = 15%` covers 15% and 30%. This is where the "20% to 30% of active exposure" figure in Section 3.3 comes from.
- **Withdrawals.** `maxWithdraw(owner) = min(convertToAssets(balanceOf(owner)), idleUsdc)`, and `maxRedeem` mirrors it, so the ERC-4626 view functions never promise more than the vault can pay. A Junior withdrawal also reverts with `JuniorCoverageTooLow()` if it would break the coverage check above.
- **Share inflation defense.** `sPolyUSDC` and `jPolyUSDC` extend OpenZeppelin Contracts `v5.7.0` `ERC4626` (pin the tag, because `master` already differs) and override `_decimalsOffset()` to return `6`. The default offset is `0`, which gives little protection. With the offset, the tranche tokens have 12 decimals. The deploy script also makes a seed deposit in the same transaction batch, so the first real depositor cannot be diluted by a donation.

### 3.6 Protocol Parameters
One table holds every tunable number, so contracts, agents, tests and UI read the same values. "Demo sandbox" is the capped Polygon Mainnet deployment used for the video.

| Parameter | Production | Demo sandbox | Enforced in |
| --- | --- | --- | --- |
| `proposalBond` and challenge bond | `500e6` (the `OptimisticOracleV3` minimum) | `5e6` | `ImplicationRegistry` |
| Arbitrator | `UmaOov3Arbitrator` | `FastChallengeArbitrator` | `ImplicationRegistry` |
| `warmupPeriod` (edge stays at cap `0`) | `2 hours` (equal to the `7200 s` OOv3 liveness) | `5 minutes` (open decision OD-2) | `ImplicationRegistry` |
| Activation price guard | `askYesB + askNoA >= 0.92e6` | Same | `ImplicationRegistry.activateEdge()` |
| Signed quote maximum age | `120 s` | `120 s` | `ImplicationRegistry.activateEdge()` |
| `r_annual` | `1e17` (`10%`) | `1e17` | `PolyStripVault` |
| `feeBps` | `25` | `25` | `PolyStripVault` |
| `disputeBuffer` | `2 days` daily crypto, `7 days` long-dated | `2 days` | Per edge, set at proposal |
| `maxHorizon` (latest allowed `T_max` from now) | `90 days` | `9 days` | `ImplicationRegistry.proposeEdge()` |
| `minStrip` | `5e6` | `5e6` | `PolyStripVault` |
| `minJuniorBps` | `1_000` | `1_000` | `TranchedCreditVault` |
| `maxUtilizationBps` | `8_500` | `8_500` | `TranchedCreditVault` |
| `maxEdgeCapBpsOfJunior` | `10_000` | `20_000` | `ImplicationRegistry.activateEdge()` |
| Total deposit cap | Set by governance | `50e6` (`$50`) | `TranchedCreditVault` |
| Revenue split | `70 / 20 / 10` (Senior / Junior / proposer) | Same | `TranchedCreditVault` |

**Demo sandbox sizing.** The video needs two 10-share strips on one edge (`$20` par, about `$19.93` advanced). Fund the sandbox with `$35` Senior and `$15` Junior. That gives an edge cap of up to `$30`, Junior coverage of `75%` against the `10%` minimum, and utilization of about `40%` against the `85%` maximum, all inside the `$50` deposit cap.

---

## 4. Adversarial Game Theory and Agentic Market Design

### 4.1 Why AI Agents Are Structurally Required
Onchain, Polymarket V1 `ConditionalTokens` stores only `conditionId = keccak256(abi.encodePacked(oracle, questionId, 2))`, where `oracle` is a `UmaCtfAdapter` contract and `questionId` maps to an unstructured English `ancillaryData` string. No Solidity contract can read English prose across 255,000+ contracts to discover implications or spot `10AM ET` vs `12PM ET`, touch vs close, or asymmetric cancellation traps.

### 4.2 Three Autonomous Agent Roles

| Agent Role | Intelligence Type | Capital Staked | Revenue Source | Core Action |
| --- | --- | --- | --- | --- |
| **Discovery Curator Agent** | LLM + Rule Parser + Onchain Wallet | Fixed O(1) Proposal Bond (`$500 USDC.e` production / `$5` Mainnet demo sandbox) | `10%` of stripping fees on active edges | Scans live Polymarket V1 Gamma + onchain `UmaCtfAdapter` `ancillaryData`, proposes `A => B` pairs. |
| **Adversarial Hunter Agent** | LLM + Rule-Diff Verifier + Onchain Wallet | Matching Challenge Bond (`$500` prod / `$5` demo) | Slashing bounty from defeated proposers | Patrols `$0`-cap warmup queue, catches semantic/timestamp/source/50-50 loopholes, submits counterexample witness. |
| **Exit Solver Agent** | Algorithmic Bot (honestly NOT LLM-driven) | Working `USDC.e` inventory | Solver spread on `IntentUnwind` fills (net of `C * feeRate * p * (1 - p)` taker fee, or `0%` maker) | Fills gasless EIP-712 sell intents onchain, unwraps CTF shares, offloads on Polymarket CLOB. |

### 4.3 Pluggable Ex-Ante Rule Arbitration (`IRuleArbitrator.sol`)
On live Polygon Mainnet, querying `OptimisticOracleV3.getMinimumBond(USDC.e)` returns **`500000000` (`$500.00 USDC.e`)**, and a disputed assertion waits for a UMA vote while `$250 USDC.e` (half of one bond, equal to the `finalFee`) goes permanently to UMA's `Store` (`0xE58480CA74f1A819faFd777BEDED4E2D5629943d`). UMA's docs describe a 24-hour commit phase and a 24-hour reveal phase, with a result in 48 to 72 hours and longer if a vote rolls over. Polymarket's own docs put a disputed market resolution at "4-6 days total".

To keep production security 100% trustless while allowing live PolygonScan slashing during a 72-hour hackathon, `ImplicationRegistry` delegates disputes through a 2-function interface `IRuleArbitrator`:

1. **`UmaOov3Arbitrator.sol` (Production Vaults):** Targets official Polygon Mainnet `OptimisticOracleV3` (`0x5953f2538F613E05bAED8A5AeFa8e6622467AD3D`) with `$500 USDC.e` Proposal/Challenge Bonds (`>= getMinimumBond`) and `7200s` liveness. Settled via the `ASSERT_TRUTH2` identifier against the two immutable `ancillaryData` strings. **Do not use `ASSERT_TRUTH` or `assertTruthWithDefaults()`.** The oracle's `defaultIdentifier()` still returns `ASSERT_TRUTH`, but UMA's Polygon identifier whitelist (`0x2271a5E74eA8A29764ab10523575b41AA52455f0`) now returns `false` for it and `true` for `ASSERT_TRUTH2`. A fork test run on Dec 3 at block `98,393,649` confirmed that `assertTruth` with `ASSERT_TRUTH` reverts with "Unsupported identifier", and that the same call with `ASSERT_TRUTH2` succeeds (Section 9.4, recipe 6).
2. **`FastChallengeArbitrator.sol` (Live Mainnet Demo Sandbox):** Deployed on Polygon Mainnet alongside a capped (`$50` max TVL, `$5 USDC.e` bond) demo registry. Settles Hunter disputes in ~60 seconds via an EIP-712 signed ruling plus pinned IPFS counterexample witness so judges see real `USDC.e` slashing on PolygonScan without multi-day UMA vote delays or `$250` fee burn.

**Implementation notes for `UmaOov3Arbitrator` (from the UMA source at commit `4549b68` and a Polygon fork run):**

- **Exact call.** `assertTruth(bytes claim, address asserter, address callbackRecipient, address escalationManager, uint64 liveness, IERC20 currency, uint256 bond, bytes32 identifier, bytes32 domainId) returns (bytes32 assertionId)`. The caller pays the bond and `asserter` gets it back, so the arbitrator first pulls both bonds and then asserts and disputes in one transaction with `disputeAssertion(assertionId, disputer)`.
- **Make every claim unique.** Two identical assertions in one block collide on `assertionId`. The `claim` bytes therefore include `edgeId` and a counter.
- **Callbacks must never revert.** The oracle calls `assertionDisputedCallback(bytes32)` and `assertionResolvedCallback(bytes32, bool)` on the recipient, and a revert there blocks the dispute or the settlement. The arbitrator's callbacks only record the result. `resolveChallenge()` reads it later.
- **Why the sandbox is not built on the same oracle.** An escalation manager can rule on a dispute without a UMA vote (`arbitrateViaEscalationManager`). But `assertTruth` still enforces the `$500` minimum bond before it reads the manager's policy, and the Store still takes half of one bond. `$5` bonds are impossible on OOv3, which is why `FastChallengeArbitrator` is a separate contract.
- **Token blacklists.** UMA's docs warn that a blacklisted `USDC.e` bond recipient freezes settlement of that assertion. The arbitrator pays bonds out with a pull pattern, so one frozen recipient cannot block an edge.

### 4.4 Edge Lifecycle and Adversarial Threat Model
Every edge moves through `PROPOSED` (`cap = 0` mandatory warmup) -> `CHALLENGED` (ex-ante `ancillaryData` adjudication via `IRuleArbitrator`) -> `ACTIVE` (gated by signed CLOB quote check `ask(YES_B) + ask(NO_A) >= $0.92`) -> `SETTLED` or `REJECTED`.

| Threat Vector | How Naive Design Fails | PolyStrip Mitigation |
| --- | --- | --- |
| `$1.98`-for-`$0.98` capital blowup | 1:1 `EdgeBond` + 1:1 LP loan cuts efficiency to 0.5x | Fixed O(1) Proposal Bond + `85/15` `TranchedCreditVault` (`sPolyUSDC` / `jPolyUSDC`). |
| Block-1 silent MEV drain on bad edge | Bot buys mispriced `$0.50` pair and drains `$0.98` instead of challenging | Mandatory `cap = 0` warmup window + `$0.92` signed CLOB sanity guard before activation. |
| Counterfactual ex-post paradox | Broken edge resolves `(0, 0)`, slashing honest Hunters or allowing free griefing | Ex-ante adjudication against immutable `ancillaryData` strings via `IRuleArbitrator`. |
| UMA OOv3 `$500` bond / multi-day vote delay | `$250` or `$5` bond reverts on Polygon `OptimisticOracleV3` | Production uses `$500 USDC.e` on `UmaOov3Arbitrator`; capped demo uses `FastChallengeArbitrator` (`$5` real `USDC.e`). |
| Asymmetric `[1, 1]` 50/50 split hole | `(A=1, B=0.5)` pays `$0.50` vs `$1.00` owed, bypassing binary slashing | Continuous payout formula + `10% to 15%` `jPolyUSDC` first-loss buffer + Hunter cancel-clause checks. |
| `redeemPositions` global ERC-1155 burn | Calling CTF `redeemPositions` burns 100% of vault shares across all edges | Virtualized per-`positionId` cash ledger (`payoutPerShare[positionId]`) in `IPositionAdapter`. |
| Polymarket `onlyOperator` CLOB + DepositWallet | Leveraged `pSpread` holder cannot flash-loan unwind; Relayer blocks unwhitelisted vaults | Gasless EIP-712 `IntentUnwind` filled by `ExitSolverAgent`; EOA share mint/transfer bypass for demo UX. |
| Rule drift after activation | The market creator posts a clarification that breaks an edge already at full cap | Hunter watches the adapter's onchain bulletin board and `GET /market-clarifications`, then calls `freezeEdge()` (Section 4.5, open decision OD-3). |
| Stale or forged activation quote | A proposer replays an old quote to pass the `$0.92` guard on a pair the market now prices as broken | EIP-712 quote bound to `edgeId` and `chainId`, `120 s` maximum age, single `quoteSigner` key named as a trust assumption (Section 5.4). |
| Deposit timing around settlement | A saver deposits one block before a large edge settles and takes revenue others funded | Cost-basis share price in the demo, linear accrual in production (Section 3.5, open decision OD-4). |
| Unsolicited ERC-1155 transfer | Someone sends extra outcome tokens to the vault to distort per-share redemption math | Payouts come from the CTF payout vector and tracked share counts, never from raw balances (Section 5.2, module 1). |
| Intent replay or theft | A solver fills the same `UnwindIntent` twice, or fills it after the trader changed their mind | Per-trader nonce, `deadline`, domain separator with `chainId` and router address, and `cancelIntent(nonce)` (Section 5.2, module 6). |

### 4.5 Edge Evidence, Witness Format, and Trap Taxonomy
The arbitration question must be narrow enough that an oracle voter, a judge, or a test can answer it. PolyStrip therefore fixes the format of the two documents that agents exchange.

**What a proposer submits.** `proposeEdge(conditionIdA, conditionIdB, expectedEndA, expectedEndB, disputeBuffer, evidenceHash)` pulls the bond and stores `evidenceHash`. The registry runs four deterministic checks before it accepts the proposal:

1. `ctf.getOutcomeSlotCount(conditionId) == 2` for both legs. This rejects unknown ids and `version: "v2"` markets, which are not prepared on the V1 CTF. Verified onchain: the live hourly market "Ethereum above 1,550 on December 3, 7AM ET?" returns slot count `0`.
2. `ctf.payoutDenominator(conditionId) == 0` for both legs, so neither market has resolved.
3. `conditionIdA != conditionIdB`, and no live edge already exists for `edgeId = keccak256(abi.encode(conditionIdA, conditionIdB))`.
4. `expectedEnd + disputeBuffer` lies between `block.timestamp + warmupPeriod` and `block.timestamp + maxHorizon`.

`evidenceHash` is the keccak256 hash of a JSON file pinned to IPFS:

```json
{
  "schema": "polystrip.edge.v1",
  "claim": "A => B",
  "a": { "conditionId": "0x...", "questionId": "0x...", "adapter": "0x65070BE9...", "ancillaryDataHash": "0x..." },
  "b": { "conditionId": "0x...", "questionId": "0x...", "adapter": "0x65070BE9...", "ancillaryDataHash": "0x..." },
  "normalized": {
    "a": { "asset": "ETH", "source": "binance", "pair": "ETH/USDT", "candle": "1m", "closeTimeEt": "2026-12-04T12:00", "comparator": ">", "strike": "1800", "fiftyFifty": "p3" },
    "b": { "asset": "ETH", "source": "binance", "pair": "ETH/USDT", "candle": "1m", "closeTimeEt": "2026-12-04T12:00", "comparator": ">", "strike": "1600", "fiftyFifty": "p3" }
  },
  "argument": "Same source, pair, candle and close time. Strike A (1800) is at or above strike B (1600) under the same strict comparator, so a close above 1800 is a close above 1600."
}
```

**What a Hunter submits.** A witness is a concrete possible world in which the edge loses money. `witnessHash` is the hash of this JSON:

```json
{
  "schema": "polystrip.witness.v1",
  "edgeId": "0x...",
  "trapClass": "DATE_MISMATCH",
  "world": [
    { "source": "binance", "pair": "ETH/USDT", "candle": "1m", "closeTimeEt": "2026-12-05T12:00", "close": "1850.00" },
    { "source": "binance", "pair": "ETH/USDT", "candle": "1m", "closeTimeEt": "2026-12-04T12:00", "close": "1550.00" }
  ],
  "resolves": { "a": "YES", "b": "NO" },
  "quotes": { "a": "<exact sentence from A's ancillaryData>", "b": "<exact sentence from B's ancillaryData>" }
}
```

The arbitrator answers one question: "Is the world possible, and do the quoted rules resolve `A` and `B` as the witness says?" If yes, the challenger wins. A witness with `resolves` of `YES / NO` shows a broken implication. A witness where only one leg resolves 50/50 shows an asymmetric-split risk and also wins.

**Trap taxonomy.** Each class has a deterministic check, and the agent test set in Section 9.6 holds at least two labeled pairs per class.

| Trap class | Example | Deterministic check that catches it |
| --- | --- | --- |
| `DIRECTION` | Proposes `ETH > $1,600 => ETH > $1,800` | Parsed `strikeA >= strikeB` under the same comparator |
| `DATE_MISMATCH` | `A`: "above $1,800 on December 5", `B`: "above $1,600 on December 4" | Close dates are equal |
| `TIME_OR_CANDLE_MISMATCH` | Noon 1-minute candle against an hourly 1-hour candle | Candle length and close time are equal |
| `SOURCE_MISMATCH` | Binance `ETH/USDT` against another exchange or pair | Source and pair are equal |
| `COMPARATOR_MISMATCH` | "at or above `$1,600`" does not imply "higher than `$1,600`" | Comparator and boundary handling are equal |
| `TOUCH_VS_CLOSE` | "hits `$1,800` at any time" against "closes above `$1,600`" | Both rules use the same observation type |
| `CANCEL_ASYMMETRY` | One rule has a 50/50 clause the other lacks, or the legs use different adapters | Same `resolvedBy` adapter and same `p3` text |
| `ASSET_MISMATCH` | BTC ladder against ETH ladder | Asset is equal |
| `CLARIFICATION_DRIFT` | A bulletin-board update changes one rule after activation | Latest update timestamp is unchanged since the proposal |

**Deterministic first, language model second.** The live daily ETH markets share one rule template (verified by reading `questions(questionID)` on the adapter): "the Binance 1 minute candle for ETH/USDT closing at 12:00 in the ET timezone (noon) on the date specified in the title has a final Close price higher than the price specified in the title", with `p1: 0, p2: 1, p3: 0.5`. For two markets that both match a known template, a parser decides the edge without a language model: every normalized field must match and `strikeA >= strikeB`. The language model handles three jobs only: markets outside known templates, writing the `argument` and `quotes` text, and reading clarifications. When the parser and the model disagree on a templated pair, the agent takes no onchain action and logs the pair for review.

**Freeze after activation (open decision OD-3).** `freezeEdge(edgeId, witnessHash)` lets anyone who posts the challenge bond set an `ACTIVE` edge's cap to `0` while the arbitrator rules. Existing strips are not touched and settle through the normal waterfall. If the challenger wins, the edge stays closed to new strips and the challenger takes the proposer's bond. If the challenger loses, the edge reopens and the proposer takes the challenge bond.

The Hunter treats four onchain events on either leg as reasons to build a witness and freeze. All four come from the adapter source (`Polymarket/uma-ctf-adapter`, `main` branch) and need no Polymarket API:

1. `AncillaryDataUpdated`: the creator posted a clarification.
2. `QuestionFlagged`: an admin started manual resolution. The adapter enforces a one-hour `SAFETY_PERIOD` (read onchain as `3600`) before `resolveManually(questionID, payouts)` can report any payout array, so the Hunter has at least one hour of warning.
3. `QuestionReset`: the first proposed answer was disputed. The adapter resets the question once and sends a second dispute to a UMA vote, so the two legs may now resolve days apart.
4. A `ConditionResolution` with payouts `[1,1]` on one leg while the other leg is still open.

### 4.6 Bond Economics
These numbers set the confidence an agent needs before it stakes a bond.

- **Production (`UmaOov3Arbitrator`).** `OptimisticOracleV3.burnedBondPercentage()` returns `0.5e18` and `getMinimumBond(USDC.e)` returns `500e6` on Polygon (both read at block `98,393,649`). On a settled dispute the oracle keeps `50%` of one bond (`$250`, equal to the UMA final fee) and pays the winner `2 * $500 - $250 = $750`. The winner nets `+$250` and the loser nets `-$500`. A Hunter should therefore challenge only when it believes it wins with probability above `2/3`, because `p * 250 > (1 - p) * 500` solves to `p > 0.667`.
- **Demo sandbox (`FastChallengeArbitrator`).** No fee is burned. The winner receives both `$5` bonds and nets `+$5`. The break-even confidence is `1/2`.
- **Time cost.** An undisputed OOv3 assertion settles after the `7200 s` liveness. A disputed one waits for a UMA vote that takes days. A daily ETH market is listed about 7 days before it ends (the December 4 ladder was created on November 27), so a disputed edge on a daily market usually cannot activate before the market ends. That outcome is acceptable: a disputed edge that never activates costs savers nothing.
- **Agent spend limits.** Each agent wallet enforces a daily bond budget in its own config (`maxBondsPerDay`), refuses to challenge without a witness that passes its own parser check, and supports a `--dry-run` mode that prints the transaction instead of sending it.

---

## 5. Smart-Contract Architecture (Solidity + Foundry)

### 5.1 Verified Polygon Mainnet Contracts (Chain ID `137`, Verified Onchain at Block `98,393,649`)
Every address below holds contract code at that block. The last column is what was read from the chain or from source. Appendix B2 holds the commands.

| Contract | Polygon Mainnet Address | Role in PolyStrip | Onchain check |
| --- | --- | --- | --- |
| **`USDC.e` (Canonical Collateral)** | `0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174` | Canonical V1 CTF & vault collateral | `symbol() = USDC`, `decimals() = 6`. The CTF holds `175.9M` of it. The offramp pause state has not been checked. |
| **Conditional Tokens (CTF V1)** | `0x4D97DCd97eC945f40cF65F87097ACe5EA0476045` | V1 ERC-1155 binary outcome token ledger | Position ids of live daily ETH markets derive from `USDC.e`. `redeemPositions` burns the caller's whole balance (source and fork recipe 3). |
| **Neg Risk Adapter** | `0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296` | Redeems NegRisk `WCOL` shares back to `USDC.e` | `col() = USDC.e`, `wcol() = 0x3A3BD7bb9528E159577F7C2e685CC81A765002E2`. It is the CTF oracle for neg risk conditions. |
| **UmaCtfAdapter (Active Dec 2026 Crypto)** | `0x65070BE91477460D8A7AeEb94ef92fe056C2f2A7` | Active adapter for daily `"Ethereum above ___"` markets (`questions(questionID)` returns full `ancillaryData`; `600s` liveness) | `ctf()` is the CTF, `optimisticOracle()` is the Managed OO below, `SAFETY_PERIOD() = 3600`. Its interface matches the `main` branch of `Polymarket/uma-ctf-adapter` (`resolveManually`, not `emergencyResolve`). It is not crypto-only: it resolved `602,234` questions in 30 days. |
| **UmaCtfAdapter v3.1.0** | `0x157Ce2d672854c848c9b79C49a8Cc6cc89176a49` | Standard V1 UMA CTF adapter | Uses an older oracle (`0xeE3Afe347D5C74317041E2618C49534dAf887c24`). Only `7` resolutions in 30 days. |
| **NegRisk UmaCtfAdapter** | `0x69c47De9D4D3Dad79590d61b9e05918E03775f24` | NegRisk V1 UMA CTF adapter | Its `ctf()` returns `0x661992aebf6BecF7BA5abB66f6b0Bf62Aa7a2E93`, not the CTF, so `getConditionId(resolvedBy, questionID, 2)` does not give the condition id (Section 5.2, module 1). |
| **UMA `OptimisticOracleV3`** | `0x5953f2538F613E05bAED8A5AeFa8e6622467AD3D` | Official Polygon OOv3 (`getMinimumBond(USDC.e) == 500e6`) for `UmaOov3Arbitrator` | `getMinimumBond = 500e6`, `defaultLiveness = 7200`, `burnedBondPercentage = 0.5e18`. Accepts `ASSERT_TRUTH2` only. |
| **UMA `ManagedOptimisticOracleV2`** | `0x2C0367a9DB231dDeBd88a94b4f6461a6e47C58B1` | Underlying oracle for active `0x65070BE9...` daily crypto markets | Proxy to `0x8c7556a42135f6a74d096d5992b33d5ebe0a5f76`. Proposers are allowlisted and only an address with the resolver role can `settle` (source and simulation). |
| **UMA `Store`** | `0xE58480CA74f1A819faFd777BEDED4E2D5629943d` | Receives the oracle fee on a settled dispute | `computeFinalFee(USDC.e) = 250e6`. Gained exactly `250e6` in fork recipe 6. |
| **UMA `IdentifierWhitelist`** | `0x2271a5E74eA8A29764ab10523575b41AA52455f0` | Decides which assertion identifiers the oracle accepts | `ASSERT_TRUTH2` is `true`, `ASSERT_TRUTH` is `false`. |
| **CTF Exchange** | `0xE111180000d2663C0091e4f400237545B87B996B` | V1 CLOB settlement (`onlyOperator`, denominated in `pUSD`) | `getCollateral()` is `pUSD`, `getCtf()` is the CTF. |
| **Neg Risk CTF Exchange** | `0xe2222d279d744050d28e00520010520000310F59` | NegRisk CLOB settlement (`onlyOperator`) | Code present. Not otherwise checked. |
| **`pUSD` (Polymarket USD)** | `0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB` | Exchange collateral and V2 collateral. Not used by the V1 vault. | `symbol() = pUSD`, 6 decimals, supply about `482M`. A direct CTF redemption still pays `USDC.e`. |
| **V2 `PositionManager`** | `0x006F54F7f9A22e0000CC2AB60031000000ae9fEF` | Ledger for `version: "v2"` markets. Out of MVP scope (Section 2.6). | Proxy with code. V2 condition ids return slot count `0` on the V1 CTF. |
| **Uniswap v4 `PoolManager` (Stretch Only)** | `0x67366782805870060151383f4bbff9dab53e5cd6` | Optional stretch `sPolyUSDC / USDC.e` secondary pool only (after M5) | Matches Uniswap's official deployments page, which also lists `PositionManager` `0x1ec2ebf4f37e7363fdfe3551602425af0b3ceef9`, `StateView` `0x5ea1bd7974c8a611cbab0bdcafcb1d9cc9b3ba5a`, `Quoter` `0x31AB0Dea31FC0ad5A54F03cD59C896eCD067447B`, Universal Router `0x1095692a6237d83c6a72f3f5efedb9a670c49223` and Permit2 `0x000000000022D473030F116dDEE9F6B43aC78BA3`. |

### 5.2 Core Contract Modules

1. **`IPositionAdapter.sol` (`LegacyCtfAdapter.sol`, `NegRiskPositionAdapter.sol`)**
   - Unifies V1 binary CTF (`USDC.e`) and NegRisk CTF (`WCOL` via `NegRiskAdapter.redeemPositions`) into `USDC.e`.
   - **Virtualized Redemption Ledger (Mandatory):** Because `ConditionalTokens.redeemPositions()` takes no `amount` parameter and burns 100% of the vault's balance for that `conditionId`, the first call to `redeemAndCache(conditionId)` redeems once, caches a cash value per share for each position, and marks `isRedeemed[conditionId] = true`. Every other edge sharing that `conditionId` settles or recombines cleanly from cached cash claims without reverting.
   - **Cash value comes from the payout vector, not from the balance change:** `payoutPerShare[positionId] = 1e6 * payoutNumerators(conditionId, slot) / payoutDenominator(conditionId)`. The balance change is used only as a safety assertion. Three reasons. First, the vault can hold both the `YES` and the `NO` position of one condition across different edges, and one `redeemPositions(USDC.e, 0x0, conditionId, [1, 2])` call pays for both, so a single balance change cannot be split per `positionId`. Second, anyone can transfer extra outcome tokens to the vault, which would inflate `usdcReceived` against `totalTrackedShares`. Third, the payout vector gives exact integers for `{0, 0.5, 1}`.
   - **Exact behavior of `redeemAndCache(conditionId)`:** revert with `NotResolved()` if `payoutDenominator == 0`. Return early if `isRedeemed[conditionId]`. Otherwise record `usdcBefore`, call `redeemPositions` once with index sets `[1, 2]`, set `isRedeemed[conditionId] = true`, and require `usdcAfter - usdcBefore >= expected`, where `expected` sums `trackedShares[positionId] * numerator / denominator` over both positions. Any surplus from donated tokens goes to the Junior Tranche.
   - **Neg risk markets need a different derivation (verified onchain).** For the live bracket market "`$1,600 to $1,700` on December 4", the condition id equals `getConditionId(NegRiskAdapter, questionID, 2)`, not `getConditionId(resolvedBy, questionID, 2)`, and its position ids use `WCOL` (`0x3A3BD7bb9528E159577F7C2e685CC81A765002E2`) as collateral, not `USDC.e`. `NegRiskPositionAdapter` must therefore redeem through `NegRiskAdapter.redeemPositions` and unwrap `WCOL`. This is extra surface that the demo does not use (open decision OD-1 proposes moving it to a stretch goal).

2. **`IRuleArbitrator.sol` (`UmaOov3Arbitrator.sol`, `FastChallengeArbitrator.sol`)**
   - `requestArbitration(bytes32 edgeId, bytes32 conditionIdA, bytes32 conditionIdB, bytes32 witnessHash) returns (bytes32 arbitrationId)`
   - `getArbitrationResult(bytes32 arbitrationId) view returns (bool settled, bool challengerWon)`

3. **`ImplicationRegistry.sol`**
   - Manages edge lifecycle (`PROPOSED -> CHALLENGED -> ACTIVE -> SETTLED` or `REJECTED`) using the configured `IRuleArbitrator` and `proposalBond` (`500e6` prod / `5e6` demo).
   - Enforces `maxCapacityUsdc = 0` during warmup and checks signed Polymarket CLOB quotes (`askYesB + askNoA >= 0.92e6`) inside `activateEdge()`.
   - **Quote format.** The Polymarket CLOB does not sign prices for onchain use, so a protocol key named `quoteSigner` signs the EIP-712 struct `ClobQuote(bytes32 edgeId, uint256 askYesB, uint256 askNoA, uint64 observedAt)`. `activateEdge()` reverts with `StaleQuote()` when `block.timestamp - observedAt > 120`, and with `PairPricedAsBroken()` when the sum is below `0.92e6`. Section 5.4 lists this key as a trust assumption.
   - **Functions and state changes** (full table in Section 5.3): `proposeEdge`, `challengeEdge`, `resolveChallenge`, `activateEdge`, `freezeEdge`, `expireEdge`, and `markSettled` (callable only by `PolyStripVault`).
   - **Events** (the UI and the evidence checklist in Section 9.7 read these): `EdgeProposed(edgeId, proposer, conditionIdA, conditionIdB, evidenceHash, warmupEnd)`, `EdgeChallenged(edgeId, challenger, witnessHash, arbitrationId)`, `EdgeRejected(edgeId, challenger, bondPaid)`, `EdgeActivated(edgeId, maxCapacityUsdc, askYesB, askNoA)`, `EdgeFrozen(edgeId, challenger, witnessHash)`, `EdgeSettled(edgeId)`.

4. **`PolyStripVault.sol`**
   - Deploys a 6-decimal ERC-20 `PSpreadToken` per active `edgeId` and tracks `pFloor` positions internally for `TranchedCreditVault`.
   - `strip(bytes32 edgeId, uint256 amount) returns (uint256 usdcOut)`: Pulls `amount` (`>= 5e6`) of `posIdYesB` and `posIdNoA`, verifies capacity and Junior Tranche ratio, mints `amount` `pSpread` to the trader, assigns `amount` `pFloor` to `TranchedCreditVault`, and sends discounted `USDC.e` atomically to the trader.
   - `recombine(bytes32 edgeId, uint256 amount)`: Burns `amount` `pSpread`, repays `amount` (`1e6` per share) to `TranchedCreditVault`, and releases raw `YES(B) + NO(A)` (or cached redeemed `USDC.e` if one leg resolved early).
   - `sweepEarlyResolution(bytes32 edgeId)` and `settleEdge(bytes32 edgeId)`: Implements continuous `{0, 0.5, 1}` payout math, pulls any `juniorShortfall` from `jPolyUSDC` so `sPolyUSDC` remains whole, and distributes `spreadPayout` to `pSpread` holders.
   - **Further details:**
     - `strip` takes a third argument, `minUsdcOut`, and reverts with `AdvanceBelowMin()` below it. The advance is deterministic, but this protects a trader if the owner changes `r_annual` or `feeBps` in the same block.
     - The trader must first call `ctf.setApprovalForAll(vault, true)`. The vault implements `onERC1155Received` and `onERC1155BatchReceived`, because the CTF calls them on every transfer to a contract.
     - `recombine` repays full par (`1e6` per share) even one block after a strip. There is no early-repayment rebate in the MVP, so a strip followed by a recombine always costs the trader `discount + feeUsdc` and never profits (invariant INV-6).
     - Settlement is pull-based. `settleEdge` stores `spreadPayoutPerShare[edgeId]` once, and each holder calls `claimSpread(edgeId, amount)`, which burns `pSpread` and pays `amount * spreadPayoutPerShare / 1e6`. No loop over holders exists.
     - Every external function that moves tokens uses a reentrancy guard and follows checks, effects, interactions, because ERC-1155 transfers call back into the receiver.
     - **Events:** `Stripped(edgeId, trader, amount, advanceUsdc, discount, feeUsdc)`, `Recombined(edgeId, payer, receiver, amount)`, `EarlySwept(edgeId, conditionId, usdcRedeemed)`, `Settled(edgeId, pRealized, seniorPayout, juniorShortfall, spreadPayout)`, `SpreadClaimed(edgeId, holder, amount, usdcOut)`.

5. **`TranchedCreditVault.sol`**
   - ERC-4626 **`sPolyUSDC`** (`85% to 90%`, Senior, maintaining a `10% to 15%` idle `USDC.e` liquidity buffer) + **`jPolyUSDC`** (`10% to 15%`, Junior Curator first-loss tranche).
   - Routes stripping and discount fees: `70%` Senior / `20%` Junior / `10%` Discovery Agent proposer.

6. **`IntentUnwindRouter.sol`**
   - Verifies gasless EIP-712 `UnwindIntent(address trader, bytes32 edgeId, uint256 spreadAmount, uint256 minUsdcOut, uint256 deadline, uint256 nonce)`.
   - `fillUnwind(UnwindIntent calldata intent, bytes calldata sig)`: Pulls `pSpread` from trader, pulls `1e6 * spreadAmount` `USDC.e` from `ExitSolverAgent`, calls `PolyStripVault.recombine(...)` delivering raw `YES(B) + NO(A)` to the Solver, and transfers `>= intent.minUsdcOut` `USDC.e` atomically to the trader.
   - **Further details:**
     - **What makes it gasless.** The trader holds `pSpread` but may hold no gas token. `PSpreadToken` therefore treats the router as a pre-approved spender, fixed at deployment, so one signature is enough and the trader sends no approval transaction. The router can only move tokens named in a valid signed intent.
     - **Solver outlay.** The solver pays `spreadAmount` (par, to the vault) plus `usdcToTrader` (to the trader), and receives `spreadAmount` of each leg. `fillUnwind` reverts with `BelowMinOut()` when `usdcToTrader < intent.minUsdcOut`.
     - **Replay protection.** The EIP-712 domain holds `chainId` and the router address (OpenZeppelin `EIP712._hashTypedDataV4`). Each `(trader, nonce)` pair fills at most once. Nonces are unordered, stored as a bitmap in the style of Permit2, so one open intent never blocks another. `cancelIntent(nonce)` lets the trader void a signed intent. A fill after `deadline` reverts with `IntentExpired()`. Signatures are checked with OpenZeppelin `SignatureChecker.isValidSignatureNow`, so a smart-contract wallet can sign through ERC-1271.
     - **Fill or kill.** The MVP has no partial fills. The first valid `fillUnwind` wins, so solvers compete on speed and on `usdcToTrader`.
     - **Worked example (live December 4 ladder, `$1,600 to $1,700`, 10 shares).** The solver sells `YES(>$1,600)` at the `0.190` bid and `NO(>$1,700)` at the `0.946` bid, for `$11.360` gross. Taker fees are `10 * 0.01 * (0.19 * 0.81 + 0.946 * 0.054) = $0.020`. After repaying `$10.00` par, at most `$1.340` is left for the trader and the solver margin together. A trader who entered at `$1.70` net therefore exits at about `$1.30`: the round trip costs roughly the two bid-ask spreads.
     - **Solver fallback with no CLOB access.** The two legs a solver receives pay at least `$1.00` per pair at resolution, which is the par it fronted. A solver that cannot reach the CLOB can simply hold both legs to resolution and redeem them. Its only risk is the `usdcToTrader` it paid for the spread value. The demo uses this path if CLOB order placement fails.
     - **Event:** `UnwindFilled(trader, solver, edgeId, spreadAmount, usdcToTrader, nonce)`.

7. **`UtilizationFeeHook.sol` + Standalone `sPolyUSDC / USDC.e` Uniswap v4 Pool (Stretch Add-On After M5)**
   - Deployed on Polygon Mainnet Uniswap v4 `PoolManager` (`0x67366782805870060151383f4bbff9dab53e5cd6`), sitting completely **outside** `PolyStripVault.strip()` so core `pFloor` and `jPolyUSDC` accounting stays untouched.
   - Lightweight ~30-line `beforeSwap` dynamic-fee hook reads `TranchedCreditVault.utilization()` and raises the swap fee when the `10% to 15%` idle `USDC.e` buffer runs low, protecting pool LPs while giving Senior `sPolyUSDC` holders instant secondary exits even at 100% vault utilization.
   - **Build facts from `Uniswap/v4-core` and `v4-periphery` (checked):**
     - The pool key's `fee` must equal `LPFeeLibrary.DYNAMIC_FEE_FLAG` (`0x800000`) exactly.
     - A dynamic-fee pool charges `0` until the hook sets a fee. This hook returns `fee | OVERRIDE_FEE_FLAG` (`0x400000`) as the third return value of `beforeSwap` on every swap, so no separate `updateDynamicLPFee` call is needed.
     - The hook address must carry `BEFORE_SWAP_FLAG` (`1 << 7`) in its lowest 14 bits. Mine the salt with `HookMiner.find(deployer, flags, creationCode, constructorArgs)` against the CREATE2 deployer `0x4e59b44847b379578588920cA78FbF26c0B4956C`. `HookMiner` now lives at `test/shared/HookMiner.sol` in `v4-periphery`. The docs still point to the old `src/utils` path.
     - `currency0` must be the lower address, or initialization reverts with `CurrenciesOutOfOrderOrEqual`. The order depends on where `sPolyUSDC` deploys.
     - `MAX_LP_FEE` is `1_000_000` (100%), and a 100% fee reverts exact-output swaps. The hook caps its fee at `50_000` (5%).
     - `sPolyUSDC` has 12 decimals and `USDC.e` has 6 (Section 3.5), so the initial `sqrtPriceX96` must include the factor of `1e6` between them.

### 5.3 Edge State Machine
Every transition has one function, one guard, and one event, so each row maps to one unit test.

| From | Function | Who may call | Guard | To |
| --- | --- | --- | --- | --- |
| (none) | `proposeEdge` | Anyone who posts `proposalBond` | The four checks in Section 4.5 | `PROPOSED` |
| `PROPOSED` | `challengeEdge(edgeId, witnessHash)` | Anyone who posts the challenge bond | `block.timestamp < warmupEnd`, and no earlier challenge on this edge | `CHALLENGED` |
| `CHALLENGED` | `resolveChallenge(edgeId)` | Anyone | Arbitrator reports `settled == true` | `REJECTED` if the challenger won, else back to `PROPOSED` |
| `PROPOSED` | `activateEdge(edgeId, cap, quote, sig)` | The proposer | `block.timestamp >= warmupEnd`, valid quote, cap within the single-edge loss bound | `ACTIVE` |
| `PROPOSED` | `expireEdge(edgeId)` | Anyone | Either market resolved before activation | `REJECTED` (bond returned) |
| `ACTIVE` | `freezeEdge(edgeId, witnessHash)` | Anyone who posts the challenge bond | None | `FROZEN` (cap `0`, existing strips untouched) |
| `FROZEN` | `resolveChallenge(edgeId)` | Anyone | Arbitrator reports `settled == true` | `ACTIVE` if the proposer won, else `CLOSED` (no new strips) |
| `ACTIVE`, `FROZEN`, `CLOSED` | `settleEdge(edgeId)` on the vault | Anyone | Both conditions resolved | `SETTLED` |

`strip()` succeeds only in `ACTIVE`. `recombine()`, `sweepEarlyResolution()`, `settleEdge()` and `claimSpread()` work in `ACTIVE`, `FROZEN` and `CLOSED`, so a dispute can never trap a trader's collateral. The proposer's bond stays locked until the edge reaches `SETTLED` or `REJECTED` (open decision OD-6).

### 5.4 Trust Assumptions and Admin Powers
A judge will ask "what can the team do with its keys?" This table is the complete answer.

| Party or key | What it can do | Worst case | Bound |
| --- | --- | --- | --- |
| `owner` (deployer) | Set `r_annual` and `feeBps` inside hard-coded ranges, set the deposit cap, pause `strip` and `deposit` | Stops new business | Can never pause `recombine`, `settleEdge`, `claimSpread` or withdrawals of idle cash. Contracts are not upgradeable. |
| `quoteSigner` | Signs the CLOB quote used by `activateEdge()` | Activates a pair the market prices as broken | The warmup challenge, the per-edge cap and the Junior Tranche still stand in front of Senior capital. |
| `rulingSigner` (demo sandbox only) | Decides disputes in `FastChallengeArbitrator` | Rules a demo dispute wrongly | The `$50` deposit cap and `$5` bonds are enforced onchain. |
| UMA voters (production) | Decide disputed assertions in `UmaOov3Arbitrator` | Rule a dispute wrongly | Same trust model that Polymarket resolution already uses. |
| Polymarket and UMA resolution | Resolve each market, including 50/50 and admin emergency paths | Two legs of one edge resolve inconsistently | The Junior Tranche absorbs the loss first (Section 3.5). Section 2.2 gives the measured base rates. |
| Bridged `USDC.e` | Collateral for every V1 position | Depeg or bridge failure | Out of scope. Every Polymarket V1 position carries the same risk. |

---

## 6. Offchain Agent Runtime and Operational Plumbing

### 6.1 Monorepo Structure
```text
polystrip/
├── contracts/                  # Foundry (Solidity 0.8.26+)
│   ├── src/
│   │   ├── ImplicationRegistry.sol
│   │   ├── PolyStripVault.sol
│   │   ├── TranchedCreditVault.sol
│   │   ├── IntentUnwindRouter.sol
│   │   ├── arbitrators/ (IRuleArbitrator.sol, UmaOov3Arbitrator.sol, FastChallengeArbitrator.sol)
│   │   ├── tokens/ (PSpreadToken.sol)
│   │   └── adapters/ (IPositionAdapter.sol, LegacyCtfAdapter.sol, NegRiskPositionAdapter.sol)
│   ├── script/                 # Polygon Mainnet deploy + verification scripts
│   └── test/                   # unit/, fork/ (Polygon Mainnet fork), invariant/
├── packages/shared/            # ABIs, EIP-712 typed data, Polymarket Gamma/CLOB client, RPC helpers
├── agents/
│   ├── discovery-agent/        # Filters Gamma version=="v1", reads resolvedBy ancillaryData, proposes edges
│   ├── hunter-agent/           # Audits warmup queue, catches rule traps, challenges on Polygon Mainnet
│   └── solver-agent/           # Prices CLOB (net of C * feeRate * p * (1 - p)), fills IntentUnwind atomically
└── apps/web/                   # Next.js + Tailwind + shadcn/ui + viem/wagmi (Mainnet + Fork Stress-Test tab)
```

### 6.2 Live Polygon Mainnet Operational Guardrails
1. **Dynamic Adapter Lookup & Clarifications (`DiscoveryAgent` & `HunterAgent`):** Filter Gamma strictly for `version == "v1"` (`negRisk: false` cumulative ladders first). Never hardcode one adapter; read `questions(questionID)` dynamically from `market.resolvedBy` (`0x65070BE9...`, `0x157Ce2d6...`, or `0x69c47De9...`). `HunterAgent` must also poll Polymarket's `GET /market-clarifications` endpoint (launched Nov 25, 2026) to catch post-launch settlement clarifications that break an active or warming implication. Verified in Polymarket's API reference: the URL is `GET https://gamma-api.polymarket.com/market-clarifications`, it needs no authentication, it filters by `market_id`, `event_id`, `question_id` or `tx_hash` (`limit` up to 100), and each record carries `content`, `state`, `clearBook`, `questionId`, `adapterAddress`, `txHash` and `txTimestamp`. Polymarket's stated policy is that a clarification "cannot change the fundamental intent of the question".
2. **Zero-Friction EOA Share Acquisition:** Polymarket `DepositWallet` accounts and gasless Relayer reject unwhitelisted third-party contracts like `PolyStripVault`. For live Mainnet flows, either transfer CLOB-purchased ERC-1155 shares to a standard MetaMask/EOA wallet (`safeBatchTransferFrom`) or mint genuine outcome shares directly onchain via `ConditionalTokens(0x4D97...).splitPosition(USDC_E, bytes32(0), conditionId, [1, 2], 10e6)`. What is confirmed: Polymarket's changelog says that from Nov 11, 2026 "the relayer will only relay transactions that interact with Polymarket contracts and a short list of supported third-party contracts". Deposit Wallets have been the default account type since May 4, 2026, and an EOA can trade on the CLOB only "if your EOA is allowlisted for trading". No Polymarket document says whether a Deposit Wallet can transfer outcome tokens out to an EOA, so that route is unverified. `splitPosition` from an EOA is verified (Section 9.4, recipe 1) and is the primary route for the demo.
3. **CLOB Minimums and Live Polymarket Fee Formula (`ExitSolverAgent`):** Enforce `amount >= 5e6` (`orderMinSize: 5`, use `10` shares in demos) and apply Polymarket's official Nov 20, 2026 fee schedule in every quote check: `fee = C * feeRate * p * (1 - p)` for takers (`feeRate = 0.01` on standard crypto ladders and economics, `0.05` on sports, elections, finance, tech, and combos, `0` on geopolitics), `0` for makers, and `0` on CTF redemption at expiry. Verified in Polymarket's fee docs: the schedule took effect on Nov 20, 2026 at 23:59 UTC, "Makers are never charged fees", and fees are in dollars (added on top of a buy, deducted from the proceeds of a sell). The live daily ETH markets carry `feeSchedule {rate: 0.01, exponent: 1, takerOnly: true}`. Two cautions: the docs give the minimum order of `5` once as shares and once as USDC, and they list no fee for split, merge or redeem without saying "free" outright.
4. **Non-Restricted Cloud Region for Agents:** Polymarket Gamma API carries regional restrictions (`"restricted": true` on daily markets, documented as "Market is geo-restricted for some jurisdictions") and can time out from `+08:00` residential networks. Polymarket's geoblock page lists the United States, United Kingdom, France, Germany, Italy, Australia, Singapore, Brazil, Russia and Ontario as close-only, among others. Documented rate limits per 10 seconds are `4,000` for Gamma in general, `300` for Gamma `/markets`, and `9,000` for the CLOB. Host the agent runner in a clean non-restricted cloud region so live RPC and Gamma reads never stall during video capture. Measured on Dec 3: direct requests to `gamma-api.polymarket.com` and `clob.polymarket.com` from a `+08:00` network timed out after 12 seconds, and the same Gamma URL returned full data through a proxy.
5. **Onchain Clarification Watch (`HunterAgent`):** Each market's `ancillaryData` ends with "Updates made by the question creator via the bulletin board at `0x65070BE9...` should be considered." The Hunter therefore polls `getUpdates(questionID, creator)` on the adapter, or subscribes to `AncillaryDataUpdated` and keeps only events where `owner == creator` (anyone can call `postUpdate` under their own address), for both legs of every warming and active edge. The creator of the daily ETH markets is `0xAC9930b2AE455a671b62dE86876A7e8587825294`. This onchain source needs no Polymarket API access, so it still works when item 4 fails. The adapter emitted `2,943` such updates in the 30 days to Dec 3.
6. **RPC Limits (measured):** `polygon-bor-rpc.publicnode.com` serves `eth_getLogs` in pages of `10,000` blocks but no historical state. `polygon.drpc.org` serves historical state but only `100` blocks of logs per call. `1rpc.io/matic` serves `50`. Polygon produced one block every `1.5` seconds (`57,600` per day). Agents index logs forward from a saved cursor and use a keyed provider, so a rate limit never stalls a challenge inside the warmup.
7. **Settlement Keeper:** A small loop watches `payoutDenominator(conditionId)` for every leg of every open edge. It calls `sweepEarlyResolution()` when the first leg resolves and `settleEdge()` when both have. Both calls are permissionless, so any agent wallet can run the loop.

---

## 7. Frontend Experience and 3-Minute Async Video Storyboard

### 7.1 Frontend Surfaces (`apps/web`)
Connected live to **Polygon Mainnet** (`Chain ID 137`) with a clearly labeled **Counterfactual Fork Stress-Test** tab:

1. **Agent Economy Command Center (Mainnet):** Live cards for Discovery Agent, Hunter Agent, and Exit Solver showing verified PolygonScan wallet links, `USDC.e` balances, bonds staked, fees earned, and slashing bounties won.
2. **Warmup Audit & Rule-Diff Inspector (Mainnet):** Side-by-side raw `ancillaryData` fetched from `UmaCtfAdapter`, highlighted semantic loopholes, pinned counterexample witness, and live PolygonScan slashing tx link.
3. **7.2x Stripper & Settlement Ledger (Mainnet):** One-click `strip()` (`10` shares -> about `$9.967 USDC.e` at a 3-day horizon + `10 pSpread`, read live from `previewStrip` and rendered to 4+ decimals), live PolygonScan tx proofs for strip, gasless `IntentUnwind`, and next-day `settleEdge()`.
4. **Counterfactual Stress-Test Arena (Anvil Polygon Fork):** Side-by-side 45% flash crash comparing a 2x Morpho/Gondor-style loan (liquidated onchain) against PolyStrip's 7.2x `pSpread` (survives untouched), plus a forced `[1, 1]` 50/50 split proving `jPolyUSDC` protects `sPolyUSDC` at `$1.00`.

**Acceptance checks for every surface:**

- **No hardcoded numbers.** Every figure on screen comes from an onchain read, a contract event, or the Gamma API, and shows its source on hover. The efficiency figure is computed from the pair on screen (Section 2.1).
- **Simulation is always labeled.** The fork tab carries a fixed banner that reads "Simulation on an Anvil fork, not Mainnet" on every frame, so a screenshot cannot pass for a Mainnet result. The benchmark loan is labeled "model of price-based lending".
- **Wrong network is blocked.** With a wallet on any chain other than `137`, the Mainnet tabs show a switch-network prompt and disable every write button.
- **Rule text is the real text.** The Rule-Diff Inspector shows `ancillaryData` decoded from `questions(questionID)` on the adapter, with the question id and a PolygonScan link, not a copy from the Gamma API.
- **Every transaction links out.** Each write shows its PolygonScan link within one block of confirmation.

### 7.2 3-Minute Async Video Storyboard
Event rules: the video must run between 2 and 4 minutes at 720p or higher, with a human voice and no sped-up footage (Section 8). Three minutes leaves a one-minute margin. Finalists also present live on Dec 7: 4 minutes of demo and 3 minutes of questions, so the same storyboard doubles as the live script.

- **0:00 to 0:30 (The Hook):** Show the day's live Polymarket `"Ethereum above ___"` ladder, explain the `$1.15 -> $0.16` (7.2x) trap as the illustrative case and the `$100` table (`1.82x` single leg vs `6.25x` PolyStrip), then show the real pair cost and efficiency for the pair about to be stripped. State the honest bracket comparison from Section 2.5 in one line: brackets win on one narrow range, stripping wins on wide ranges, existing holdings, and pairs across events.
- **0:30 to 1:10 (Beat 1: Live Mainnet Hunter Slashing):** Show Discovery Agent (run with `--careless`) proposing a real V1 pair with a cross-date trap in its `ancillaryData`: "above `$1,800` on the later date" paired with "above `$1,600` on the earlier date". Hunter Agent catches it during warmup, wins the real `$5 USDC.e` bond via `FastChallengeArbitrator` on Polygon Mainnet, and opens the PolygonScan tx hash. An hourly `10AM ET` versus daily `12PM ET` pair is not usable as the trap: the hourly ETH markets are `version: "v2"`, they are not on the V1 CTF, and the registry rejects them before any Hunter sees them (Section 4.5).
- **1:10 to 2:10 (Beat 2: Live Mainnet Strip, Unwind & Next-Day Settlement):** Strip `10` real Polymarket V1 daily ETH shares on Polygon Mainnet, show the advance (about `$9.967 USDC.e` at a 3-day horizon) returning immediately on PolygonScan, execute a real gasless `IntentUnwind` on a second strip, and show the real next-day PolygonScan `settleEdge()` redemption after Polymarket's `UmaCtfAdapter` (`0x65070BE9...`) resolved at `12:15 PM ET`.
- **2:10 to 2:50 (Beat 3: Counterfactual Anvil Fork Stress Test):** Trigger a 45% flash crash on the fork tab: 2x Gondor/Morpho-style loan liquidates on the left while 7.2x PolyStrip survives on the right; trigger a `[1, 1]` 50/50 split proving Senior `sPolyUSDC` still redeems at `$1.00`.
- **2:50 to 3:00 (Closing Punch):** Zero permission from Polymarket, live verified Polygon Mainnet settlement, real adversarial AI economy unlocking zero-liquidation prediction-market capital efficiency.

---

## 8. 72-Hour Execution Plan and Team Ownership (Dec 3 to Dec 6, 2026)

**Event timing.** The event schedule and the event details page agree: hacking begins Thursday Dec 3 at 12:00 pm EST, and "All projects must be submitted by Sunday, December 6th 2026 at 12:00 pm EST". Round 1 judging is asynchronous and starts that afternoon. Round 2 is live finalist judging on Monday Dec 7 at 12:00 pm. Dec 10 is only the closing. The build window is 72 hours. All times below are EST. Malaysia time is 13 hours ahead, so the deadline is Monday Dec 7 at 01:00 MYT.

- **Engineer 1 (Smart Contracts & Mainnet Deploy Lead):** Solidity contracts, Foundry unit/fork/invariant suite, Polygon Mainnet deploy + PolygonScan verification (`UmaOov3Arbitrator` + `FastChallengeArbitrator`), and mock 2x liquidatable vault for Beat 3.
- **Engineer 2 (Agent Runtime & Polymarket Data Lead):** Cloud-hosted V1 Gamma + dynamic `resolvedBy` `UmaCtfAdapter` + `GET /market-clarifications` indexer, Discovery Agent, Hunter Agent, Exit Solver Agent (exact Polymarket `C * feeRate * p * (1 - p)` fee math), EOA share acquisition helper, and live wallet P&L telemetry.
- **Engineer 3 (Frontend, Visualizer & Video Lead):** Next.js + Tailwind + `shadcn/ui` app wired to live Polygon Mainnet + Fork Stress-Test tab, PolygonScan deep links, and crisp <3-minute video production.

### The Real Settlement Windows
Two facts fix the schedule. First, a daily ladder ends at 12:00 pm EST and resolves about 12 minutes later. Second, the last V1 daily ETH ladder is December 7: the Dec 8 and Dec 9 ladders are already `version: "v2"` in the Dec 3 Gamma snapshot, because crypto markets created from Dec 1 at 2:00 PM EST use Polymarket Protocol V2.

| V1 ladder | Ends (EST) | Can its settlement be in the submitted video? |
| --- | --- | --- |
| Dec 4 | Fri 12:00 pm (hour 24) | Only if the Mainnet contracts are live by about hour 20. Treat it as a bonus rehearsal. |
| Dec 5 | Sat 12:00 pm (hour 48) | Yes. This is the planned window. Resolution took 41 to 51 minutes on three of the last four Saturdays. |
| Dec 6 | Sun 12:00 pm (hour 72) | No. It resolves at the submission deadline. A strip on it can be settled on Mainnet before live judging on Dec 7. |
| Dec 7 | Mon 12:00 pm | No. It ends as live judging starts. It is the last V1 ladder. |

The video therefore has one planned real settlement, on the Dec 5 ladder. If the team misses it, the video shows the real Mainnet strip and unwind plus a clearly labeled fork settlement, and the team settles a Dec 6 ladder strip on Mainnet in time to show it live on Dec 7.

### Milestones

| Milestone | Deadline (EST) | Hour | Outcome | Check that closes it |
| --- | --- | --- | --- | --- |
| **M1** Bootstrap | Thu Dec 3, 6:00 pm | 6 | Repo, Foundry project, archive RPC, cloud agent runner | Every command in Appendix B2 prints its listed value. The six recipes of Section 9.4 pass as `contracts/test/fork/ForkRecipes.t.sol`. The runner prints the Dec 5 ladder's 11 strikes, each with `version == "v1"`. |
| **M2** Core contracts | Fri Dec 4, 10:00 am | 22 | `ImplicationRegistry`, `PolyStripVault`, `TranchedCreditVault` (`sPolyUSDC`/`jPolyUSDC`), `LegacyCtfAdapter`, `FastChallengeArbitrator`, `IntentUnwindRouter` | `forge test --match-path "test/unit/*"` passes with every L1 row of Section 9.2. |
| **M3** Fork suite + **Polygon Mainnet deploy** | Fri Dec 4, 10:00 pm | 34 | Global-burn virtualization, `[1, 1]` split, warmup MEV-drain and `UmaOov3Arbitrator` (`$500` bond) tests green on a Polygon fork; contracts deployed, verified and funded with `USDC.e` | L2 and L3 pass. All six gates of Section 9.8 are true. Evidence rows E1 and E2 are recorded. |
| **M4** **Live Mainnet Beats 1 & 2** | Sat Dec 5, 10:00 am (hard stop 11:30 am) | 46 | `$5` Hunter slashing on a real V1 cross-date trap; clean Dec 5 pair activated; two `10-share` strips; one live `IntentUnwind` | Evidence rows E3 to E9 are recorded before the ladder ends at 12:00 pm. |
| **M5** **Real Mainnet settlement + feature freeze** | Sat Dec 5, 1:00 pm | 49 | Real `UmaCtfAdapter` resolution, `settleEdge()`, `claimSpread` | Evidence rows E10 to E12 are recorded. After this point the team ships fixes only. |
| **M6** QA + live web + stress tab | Sat Dec 5, 10:00 pm | 58 | Deployed web URL reading real Mainnet state; Beat 3 fork stress tab; agent evaluation | Section 9.6 thresholds hold in three runs. The UI acceptance checks of Section 7.1 pass on the deployed URL. The fork replay script runs five times in a row with no failure. |
| **M7** Video + submission | Sun Dec 6, 10:00 am | 70 | 2 to 4 minute video, public repository, AI-use notes, submission form | The submission is confirmed with two hours of buffer before the 12:00 pm deadline. |

A milestone is closed only when its check passes. Nobody decides "done" by feel. Beats 1 and 2 need about 30 minutes of chain time when scripted: one planted proposal, one challenge and ruling, one clean proposal, the 5-minute sandbox warmup, activation, two `splitPosition` calls, two strips and one unwind. The Uniswap v4 pool and `UtilizationFeeHook` are attempted only after M5, and only if M6 is on track.

### Event Rules That Bind the Repository
These come from the event details page (`ethglobal.com/events/agenticmarkets/info/details`, read at kickoff).

- **Start Fresh (Classic "From Scratch" track).** "All work on your project must begin after the hackathon officially starts. Any prior project-specific code, designs, or assets are not allowed unless they're from public libraries or starter kits. Projects built before the event may still participate but won't qualify for partner prizes or the Finalist category." The team writes all code, UI designs and assets after kickoff. `PRD.md` and `README.md` are planning documents.
- **Planning files must stay in the repository.** "If you use [a spec-driven workflow], you must include all spec files, prompts, and planning artifacts in your submission repository." Keep `PRD.md` in the repo and do not squash its history.
- **AI use must be documented.** "Clearly document in your submission where and how AI tools were used", by file or part. Add an "AI usage" section to `README.md` and keep it current.
- **Commit history matters.** "Submissions with large single commits or missing histories may be disqualified." Commit small and often from the first hour.
- **Video.** Between 2 and 4 minutes, 720p or higher, recorded on a computer, with a human voice. Sped-up footage, text-to-speech, and music with captions in place of speech all lead to rejection. Waiting time may be cut.
- **Prizes and judging.** A team selects at most 3 partner prizes. Round 1 screens projects, and typically the top 20% advance to live judging, where each team gets 4 minutes of demo and 3 minutes of questions. The team size limit is 5.

### How the Judging Criteria Map to This PRD

| Criterion (event wording) | What the team shows |
| --- | --- |
| Technicality: "How complex is the problem you're addressing, and how sophisticated is your solution?" | Fork tests against the real CTF and the real UMA oracle, ten invariants, and the virtualized redemption ledger (Section 9). |
| Originality: "Is your project introducing a new idea or creatively solving an existing problem?" | No project among 19,570 past ETHGlobal submissions strips the guaranteed floor of an implication pair (Section 2.2). |
| Practicality: "How complete and functional is your project? Could it be used by its target audience today?" | Real Mainnet transactions on real Polymarket tokens, with the V2 cutover addressed openly (Section 2.6). |
| Usability (UI/UX/DX): "How intuitive is your project?" | One-click strip, a gasless exit, and the acceptance checks of Section 7.1. |
| WOW Factor | A live agent losing a real bond onchain for proposing a bad pair. |

### Schedule Facts from Measured Data
- **Resolution time.** Daily ladders resolved a median of 12.5 minutes after 12:00 pm EST over the last 30 days. The plan's settlement window is Saturday Dec 5, and Saturdays have been slow, so M5 allows a full hour.
- **Resolution depends on UMA's resolver bots.** On the Managed Optimistic Oracle only an address with the resolver role can settle a request, and the adapter's `resolve()` reverts with `NotReadyToResolve()` until that happens. The team cannot speed it up.
- **Pairs can be proposed early.** Each ladder is listed about 7 days before it ends, and the Dec 5, 6 and 7 ladders already exist. The clean pair for Beat 2 can be chosen, proposed and warmed up hours before the strip.
- **Markets move.** The illustrative example uses prices that do not match the live ladder (ETH read `$1,522` at the snapshot). Pick the demo pair on the day, from live prices, using the efficiency formula in Section 2.1.

### Risk Register

| # | Risk | Evidence | Response |
| --- | --- | --- | --- |
| R1 | Polymarket's Gamma and CLOB APIs are unreachable from the team's network | Direct requests timed out from a `+08:00` network, and the same URL answered through a proxy | Run agents in a cloud region. As a fallback, discover markets from the adapter's `QuestionInitialized` logs, which carry the full `ancillaryData`. |
| R2 | Fork tests cannot load the pinned block | Two of three public RPCs refused historical state at kickoff | Get a keyed archive endpoint at M1. Foundry caches the fork after the first run. |
| R3 | The production arbitrator reverts on Mainnet | `ASSERT_TRUTH` is no longer whitelisted (Section 4.3) | Use `ASSERT_TRUTH2`. Keep the preflight line in Appendix B2. |
| R4 | The Dec 5 ladder is disputed, resolves late, or the team misses the strip | `0` disputes in `1,320` ladder markets over 30 days, slow path up to 51 minutes on Saturdays, and only one planned window | The keeper calls `settleEdge()` as soon as both legs resolve. If the window is missed, use the fallback in "The Real Settlement Windows": a labeled fork settlement in the video and a real Dec 6 ladder settlement before live judging. |
| R5 | The trader cannot move CLOB-bought shares to an EOA | Polymarket wallet rules (Section 6.2) | Mint through `splitPosition`, which recipe 1 proved. Ten pairs cost `$20` and leave `10 YES(A) + 10 NO(B)` that can be sold or held. |
| R6 | The solver cannot sell legs on the CLOB | Same API reachability and account rules as R1 | Hold both legs to resolution. They pay at least par (Section 5.2, module 6). |
| R7 | The language model misjudges a pair on camera | Models are not deterministic | The parser decides templated ladder pairs. The model only writes the explanation (Section 4.5). |
| R8 | A key leaks during the hackathon | Hot keys on laptops and cloud runners | Fresh keys, a `$50` onchain deposit cap, and `$5` bonds bound the loss. |
| R9 | The build runs late | 72 hours, three engineers | Cut in the order below. |
| R10 | Judges see a product built for a market type that is ending | New crypto markets use Protocol V2 from Dec 1, and Dec 7 is the last V1 daily ETH ladder | State it first, as Section 2.6 does. Show that only `IPositionAdapter` changes for V2. |
| R11 | A trader's Polymarket wallet cannot call the vault | Since Nov 11 the relayer only relays calls to Polymarket contracts and "a short list of supported third-party contracts" | The demo uses a plain EOA funded through `splitPosition`. Production needs either a listing on that allowlist or users who hold tokens in an EOA. |

**Cut order when behind schedule.** Drop the first item that is still unfinished, and never drop anything below the line.

1. `UtilizationFeeHook` and the Uniswap v4 pool (already outside the 72-hour core path).
2. `NegRiskPositionAdapter` (already outside the core path, because the demo uses `negRisk: false` markets only).
3. The Mainnet deployment of `UmaOov3Arbitrator` (keep its fork test, which is the proof).
4. `sweepEarlyResolution()` on Mainnet (keep it in fork tests).
5. Agent Economy Command Center telemetry beyond wallet links and balances.

Never cut: `strip`, `settleEdge`, `claimSpread`, `fillUnwind`, the `FastChallengeArbitrator` slashing flow, and the fork stress test.

### Uniswap Foundation (`$3,000` Build with Uniswap) Submission Checklist
Complete all four items before the Dec 6, 12:00 pm EST deadline once the stretch-goal `sPolyUSDC / USDC.e` Uniswap v4 pool and `UtilizationFeeHook` are live on Polygon Mainnet. The prize page confirms the `$3,000` "Build with Uniswap" pool (`$1,500`, `$1,000`, `$500`), a public repository, `FEEDBACK.md`, and the feedback form, and states no chain restriction. A team may select at most 3 partner prizes in total:

1. **Public open-source repository:** Switch `Marcussy34/polystrip` from private to public before final submission.
2. **Contract line pointers in `README.md`:** Link the exact `UtilizationFeeHook.sol` and pool deployment script file paths and line numbers inside `README.md`.
3. **`FEEDBACK.md` in repo root:** Document concrete developer feedback from deploying Uniswap v4 on Polygon Mainnet (`PoolManager`, `HookMiner`, `USDC.e` currency sorting).
4. **Uniswap Developer Feedback Form:** Submit the completed form at `https://developers.uniswap.org/hackathon-feedback` with the direct link to `FEEDBACK.md`.

---

## 9. Verification Suite and Judge Q&A Playbook

A requirement counts as done only when its named test passes and, where Section 9.7 lists it, its Mainnet transaction is recorded. The suite has five levels.

| Level | What it proves | Command |
| --- | --- | --- |
| L1 Unit | Contract logic against a mock CTF and a mock `USDC.e` | `forge test --match-path "test/unit/*"` |
| L2 Fork | Behavior against the real Polygon contracts at a pinned block | `forge test --match-path "test/fork/*"` |
| L3 Invariant | Properties hold under random sequences of actions | `forge test --match-path "test/invariant/*"` |
| L4 Agent evaluation | Agents classify a labeled set of market pairs correctly | `pnpm --filter agents eval` |
| L5 Mainnet evidence | The deployed system did what the video claims | The checklist in Section 9.7 |

**Fork setup.** All fork tests pin `FORK_BLOCK = 98_393_649`. Every address in Section 5.1 and every fixture in Appendix B was read at that block, and the December 4 markets are still unresolved there, so each test forces the outcome it needs. A pinned fork needs an archive RPC. On Dec 3, `polygon-bor-rpc.publicnode.com` refused historical calls, `1rpc.io/matic` failed on some blocks, and `polygon.drpc.org` answered. Put a keyed archive endpoint in `POLYGON_ARCHIVE_RPC` at M1.

**Do not resolve markets through the adapter in a fork test.** On the Managed Optimistic Oracle only an address with the resolver role can `settle` a request. A test that warps past liveness and calls `adapter.resolve()` reverts with `NotReadyToResolve()`. Recipe 2 below reports payouts straight to the CTF while impersonating the adapter, which is what the adapter itself does at the end of `resolve()`.

### 9.1 Mandatory Foundry Verification Tests
1. **`test_GlobalRedeemVirtualization`:** Two edges sharing Market A on Polygon fork; resolving and settling Edge 1 triggers global `ctf.redeemPositions`, and Edge 2 still settles and recombines via cached `payoutPerShare[positionId]`.
   **Pass condition:** after Edge 1 settles, the vault's CTF balance for both positions of Market A is `0`, and Edge 2's `settleEdge` pays the Appendix C value for its state without reverting.
2. **`test_AsymmetricFiftyFiftySplitSolvency`:** Force `(A = 1, B = [1, 1])` (`P_realized = $0.50`); assert `jPolyUSDC` absorbs `$0.50` and `sPolyUSDC` stays 100% whole at `$1.00`.
   **Pass condition:** for 10 pairs, `P_realized == 5_000_000`, `juniorAssets` falls by exactly `5_000_000`, and `sPolyUSDC.convertToAssets(1e12)` (the value of one whole share) does not fall. The real CTF returned exactly `5_000_000` for this state in a fork run (Section 9.4, recipe 2).
3. **`test_WarmupBlocksMevDrain`:** Propose a mispriced `$0.50` edge; assert `strip()` reverts during warmup (`cap = 0`) and `activateEdge()` reverts on the `$0.92` CLOB sanity check.
   **Pass condition:** `strip()` reverts with `EdgeNotActive()` at every timestamp before activation, and `activateEdge()` reverts with `PairPricedAsBroken()` for a signed quote of `0.50e6`.
4. **`test_UmaOov3ProductionArbitration`:** Fork test against real Polygon `OptimisticOracleV3` (`0x5953...`) verifying `$500 USDC.e` bond acceptance, assertion, dispute, and slashing payout.
   **Pass condition:** the arbitrator uses `ASSERT_TRUTH2`. A `499e6` bond reverts with "Bond amount too low". After a dispute and a vote for the challenger, the challenger nets `+250e6`, the proposer nets `-500e6`, the UMA Store gains `250e6`, and the edge is `REJECTED`. The fork run produced exactly these three balances (Section 9.4, recipe 6).
5. **`test_FlashCrashZeroLiquidationVsMorpho2x`:** Drop interim `YES(B)` price by 45%; assert 2x LTV benchmark loan liquidates while 7.2x PolyStrip `pSpread` remains open and unwinds via `IntentUnwindRouter`.
   **Pass condition:** the benchmark is a mock lending vault with a mock price feed. It models price-based lending in general and is not Gondor's or Morpho's code, and the UI label says so. After the feed drops 45%, the benchmark's `liquidate()` succeeds. Every PolyStrip storage slot for the position is unchanged, because no PolyStrip function reads a price after activation. `fillUnwind` and a later `settleEdge` both still pay in full.

### 9.2 Requirement-to-Test Matrix
Each row is one behavior the PRD promises, the test that proves it, and the exact pass condition. Test names are binding, so a reviewer can run `forge test --match-test <name>`.

| ID | Requirement | Test | Level | Pass condition |
| --- | --- | --- | --- | --- |
| REG-1 | The registry rejects conditions it cannot strip | `test_Propose_RevertsOnUnknownCondition` | L2 | Proposing the `version: "v2"` condition `0x019e64dc...` (Appendix B) reverts with `ConditionNotBinaryV1()` |
| REG-2 | No resolved or duplicate edges | `test_Propose_RevertsOnResolvedOrDuplicate` | L1 | Reverts with `ConditionResolved()` and `EdgeExists()` |
| REG-3 | A challenge during warmup kills a bad edge | `test_Challenge_HunterWinsBond` | L1 | Edge ends `REJECTED`; in the sandbox the Hunter nets `+5e6` and the proposer nets `-5e6` |
| REG-4 | The activation guard cannot be bypassed | `test_Activate_Reverts_{BeforeWarmupEnd, StaleQuote, WrongSigner, WrongEdgeId, CapAboveJunior}` | L1 | One named error per case |
| REG-5 | Freezing stops new strips and never traps exits | `test_Freeze_BlocksStripsKeepsExits` | L1 | `strip` reverts; `recombine`, `settleEdge`, `claimSpread` succeed in `FROZEN` and `CLOSED` |
| VLT-1 | Strip pricing matches the spec to the unit | `test_StripGoldenVectors` | L1 | All 17 rows of Appendix C, Table C1 match exactly |
| VLT-2 | Every strip limit is enforced | `test_Strip_Reverts_{EdgeNotActive, EdgeMatured, LegAlreadyResolved, BelowMinStrip, EdgeCapExceeded, JuniorCoverageTooLow, UtilizationTooHigh, AdvanceBelowMin}` | L1 | One named error per case |
| VLT-3 | Settlement is right in all nine outcome states | `test_PayoutMatrixAllNineStates` | L2 | All nine rows of Table C2 match, using real CTF payouts |
| VLT-4 | Losses hit Junior first, then Senior | `test_Waterfall_JuniorThenSenior` | L1 | With Junior at `3e6` and a `5e6` shortfall, Junior ends at `0` and Senior falls by `2e6` |
| VLT-5 | Early sweep follows the five-row rule | `test_SweepEarly_{ANo, BYes, AYesReverts, BNoReverts, FiftyFifty}` | L2 | Matches the table in Section 3.4 |
| VLT-6 | A strip then a recombine never profits | `testFuzz_StripRecombineNeverProfits(amount, dt)` | L1 | Trader's `USDC.e` change is `<= 0` for every fuzz input |
| VLT-7 | Donated outcome tokens change nothing | `test_DonatedSharesDoNotChangePayouts` | L2 | Every edge's payout equals its Table C2 value after a 1,000-share donation |
| VLT-8 | Odd amounts lose at most dust | `test_OddAmountFiftyFiftyDust` | L2 | `amount = 10_000_001`, both legs 50/50: `P_realized == 10_000_000`, Junior covers `1` unit |
| VLT-9 | The overdue fee never exceeds the surplus | `testFuzz_OverdueFeeCappedBySpread(lateBy)` | L1 | `overdueFee <= spreadPayout` always |
| VLT-10 | Token callbacks cannot reenter | `test_Reentrancy_{Strip, Recombine, ClaimSpread}` | L1 | A malicious ERC-1155 receiver that reenters gets a revert |
| TCV-1 | The tranche tokens follow ERC-4626 | a16z `erc4626-tests` property suite on `sPolyUSDC` and `jPolyUSDC` | L1 | All properties pass |
| TCV-2 | First-depositor inflation attack fails | `test_FirstDepositorCannotInflate` | L1 | Victim loses less than `1` unit per `1e6` deposited |
| TCV-3 | A strip does not move the share price | `test_StripDoesNotMoveSharePrice` | L1 | `convertToAssets(1e12)` is equal before and after |
| TCV-4 | Withdrawals respect idle cash | `test_WithdrawCappedByIdle` | L1 | `maxWithdraw` equals `min(assets owned, idle)`, and a larger withdrawal reverts |
| TCV-5 | Revenue splits `70 / 20 / 10` with no lost unit | `test_RevenueSplitGoldenVectors` | L1 | Matches Table C1, and the three parts sum to the revenue |
| TCV-6 | The sandbox deposit cap holds | `test_DepositCapEnforced` | L1 | A deposit that lifts total deposits above `50e6` reverts |
| IUR-1 | An unwind moves exactly the right balances | `test_FillUnwind_Balances` | L2 | Trader: `-spreadAmount pSpread`, `+usdcToTrader`. Solver: `-(spreadAmount + usdcToTrader)`, `+spreadAmount` of each leg. Vault: `+spreadAmount` |
| IUR-2 | An intent cannot be replayed, stolen or used late | `test_FillUnwind_Reverts_{Replay, Cancelled, Expired, WrongSigner, BelowMinOut}` | L1 | One named error per case |
| IUR-3 | The exit is truly gasless for the trader | `test_FillUnwind_TraderHasNoGas` | L2 | Trader's native balance is `0` before and after, and the fill succeeds |
| ARB-1 | Production arbitration works on the real oracle | `test_UmaOov3ProductionArbitration` | L2 | See Section 9.1, test 4 |
| ARB-2 | A sandbox ruling cannot be forged or reused | `test_FastChallenge_Reverts_{WrongSigner, ReusedRuling}` | L1 | One named error per case |
| ADM-1 | The owner cannot block exits | `test_Pause_OnlyBlocksStripAndDeposit` | L1 | While paused, `recombine`, `settleEdge`, `claimSpread` and `withdraw` succeed |
| ADM-2 | Parameters stay in range | `test_SetParams_RevertsOutOfRange` | L1 | `r_annual > 50%` or `feeBps > 100` reverts |
| HOOK-1 (stretch) | The hook fee rises as idle cash falls | `test_HookFeeTracksUtilization` | L2 | Fee is monotonic in `utilization()` and within the pool's fee limits |

### 9.3 Invariants
The invariant suite uses one handler contract with three traders, two savers, one solver and one resolver. The resolver impersonates the adapter and reports random payouts from `[1,0]`, `[0,1]` and `[1,1]`, so the suite also reaches the loss states of an invalid edge. Settings: `runs = 256`, `depth = 64`, `fail_on_revert = false`.

| ID | Invariant |
| --- | --- |
| INV-1 | For every edge, `pSpread.totalSupply() == edge.outstandingPar`. |
| INV-2 | Before redemption, the vault's CTF balance of each position is at least the sum of tracked shares over all edges that use it. |
| INV-3 | `edge.outstandingPar <= edge.maxCapacityUsdc`, and an edge that never reached `ACTIVE` has `outstandingPar == 0`. |
| INV-4 | The books balance: `idleUsdc + totalOutstandingAdvance == seniorAssets + juniorAssets + proposerFeesOwed + unclaimedSpreadPayouts`. |
| INV-5 | While `juniorAssets > 0`, the `sPolyUSDC` share price never falls. |
| INV-6 | No actor ends a `strip` then `recombine` sequence with more `USDC.e` than it started with. |
| INV-7 | After every successful `strip`, the Junior coverage and idle buffer limits of Section 3.5 hold. |
| INV-8 | For every settled edge, `seniorPayout + spreadPayout == P_realized` and `seniorPayout + juniorShortfall == amount`. |
| INV-9 | Each `(trader, nonce)` pair is filled at most once. |
| INV-10 | `recombine`, `settleEdge`, `claimSpread` and `withdraw` (up to idle cash) never revert because of `paused` or edge state `FROZEN` or `CLOSED`. |

### 9.4 Fork Test Recipes (Executed on a Polygon Fork)
These six recipes were run against a fork of Polygon at block `98,393,649`, using only `forge-std`. All six passed. They are the building blocks for every L2 test.

```solidity
// Setup shared by all recipes. A = 1,800 strike, B = 1,600 strike on the December 4 ladder (Appendix B).
vm.createSelectFork(vm.envString("POLYGON_ARCHIVE_RPC"), 98_393_649);

// Recipe 1: get real outcome tokens without touching the CLOB.
deal(USDC_E, trader, 100e6);                                  // forge-std finds the USDC.e balance slot
vm.startPrank(trader);
IERC20(USDC_E).approve(CTF, type(uint256).max);
ICTF(CTF).splitPosition(USDC_E, bytes32(0), COND_A, sets, 10e6);   // sets = [1, 2] gives 10 YES(A) + 10 NO(A)
ICTF(CTF).splitPosition(USDC_E, bytes32(0), COND_B, sets, 10e6);   // 10 YES(B) + 10 NO(B)
vm.stopPrank();

// Recipe 2: force any resolution. The CTF derives the condition id from msg.sender,
// so the test impersonates the UmaCtfAdapter that owns the question.
uint256[] memory p = new uint256[](2);
p[0] = 1; p[1] = 1;                                           // [1,1] = 50/50, [1,0] = YES, [0,1] = NO
vm.prank(UMA_CTF_ADAPTER);                                    // 0x65070BE9...
ICTF(CTF).reportPayouts(QUESTION_ID_B, p);

// Recipe 6: stand in for the UMA vote after a dispute. Price 0 means "the assertion is false".
vm.mockCall(oov3.cachedOracle(), abi.encodeWithSignature("getPrice(bytes32,uint256,bytes)"), abi.encode(int256(0)));
oov3.settleAssertion(assertionId);
```

| Recipe | What it showed on the real contracts |
| --- | --- |
| 1. Deal and split | `deal()` works on `USDC.e`. Splitting `10e6` on two markets costs `20e6` and yields `10e6` of each of the four tokens. |
| 2. Asymmetric 50/50 | With `A = [1,0]` and `B = [1,1]`, redeeming `10e6 YES(B)` and `10e6 NO(A)` returns exactly `5_000_000`. After a 50/50, `payoutDenominator == 2` and both numerators are `1`. Slot `0` is `YES`. |
| 3. Global burn | A holder with `15e6 NO(A)` (two edges) and `3e6 YES(A)` loses all of both balances in one `redeemPositions` call and receives one payment of `15e6`. |
| 4. Odd amount dust | `10_000_001` pairs with both legs 50/50 return `10_000_000`. |
| 5. Wrong oracle | `reportPayouts` from any address other than the adapter reverts. |
| 6. OOv3 bond and dispute | `ASSERT_TRUTH` reverts with "Unsupported identifier". `ASSERT_TRUTH2` with a `499e6` bond reverts with "Bond amount too low". With `500e6`, after a dispute and a vote against the asserter, the disputer holds `1250e6` of its starting `1000e6`, the asserter holds `500e6`, and the Store gained `250e6`. |

### 9.5 Static Analysis, Coverage, and Gas
- **Coverage:** `forge coverage --match-path "test/unit/*"` reports at least `90%` line coverage and `80%` branch coverage for `contracts/src`, excluding `UtilizationFeeHook.sol`.
- **Static analysis:** `slither contracts/ --exclude-dependencies` leaves zero high or medium findings without a written one-line triage note in the pull request.
- **Gas:** `forge snapshot` records `strip`, `recombine`, `fillUnwind`, `settleEdge` and `claimSpread`. There is no hard limit. The numbers go into the README so judges can see the cost of one strip on Polygon.
- **Continuous integration:** one workflow runs L1 and L3 on every push, and L2 when `POLYGON_ARCHIVE_RPC` is set as a secret.
- **Source verification:** `forge verify-contract --chain 137 <address> src/X.sol:X --etherscan-api-key $ETHERSCAN_API_KEY --watch`. One Etherscan V2 key covers PolygonScan. The team has not yet run this against Polygon, so do one throwaway verification before M3.

### 9.6 Agent Evaluation
Agents are probabilistic, so "it worked once in the demo" does not count. The evaluation runs offline against a fixed, labeled file.

- **Data set:** `agents/evals/pairs.jsonl` with at least 40 market pairs. Twenty are valid same-day ladder pairs. Twenty are traps, at least two per class in Section 4.5. Each record stores both full `ancillaryData` strings as read from the adapter at the fork block, the label, and for traps the expected witness. A class with no live V1 example (for instance `TOUCH_VS_CLOSE`) uses a hand-written rule text marked `"synthetic": true`.
- **Parser:** classifies 100% of templated pairs correctly. This is a plain unit test with no model call.
- **Hunter Agent:** flags at least 19 of 20 traps, challenges at most 1 of 20 valid pairs, and every witness passes schema validation with `quotes` that are exact substrings of the stored `ancillaryData`.
- **Discovery Agent (honest mode):** proposes none of the 20 traps and at least 18 of the 20 valid pairs.
- **Stability:** the thresholds hold in three consecutive runs. The report records model name, token count and seconds per pair. The target is under 30 seconds per pair, so an 11-strike ladder (55 ordered pairs) is audited by the parser instantly and by the model inside the sandbox warmup.
- **Exit Solver Agent:** unit tests check its fee math against Table C3, and that it declines any intent where `bidSum - fees - par - minUsdcOut` is below its configured margin.
- **Demo honesty flag:** Beat 1 needs a bad proposal. The Discovery Agent gets a `--careless` flag that skips the date check, and the video states that the trap was planted.

### 9.7 Mainnet Evidence Checklist
The team records one transaction hash per row in the README. The last column says what a reviewer checks on PolygonScan, so "it is on Mainnet" becomes checkable.

| # | Beat | Call | What a reviewer checks |
| --- | --- | --- | --- |
| E1 | Setup | Contract creation | Every contract shows verified source, and the deposit cap constant reads `50e6` |
| E2 | Setup | `deposit` on `sPolyUSDC` and `jPolyUSDC` | Two `USDC.e` transfers: `35e6` and `15e6` |
| E3 | 1 | `proposeEdge` (planted trap) | `EdgeProposed` with both condition ids, and a `5e6` bond transfer |
| E4 | 1 | `challengeEdge` | `EdgeChallenged` with `witnessHash`; the pinned witness JSON hashes to that value |
| E5 | 1 | `resolveChallenge` | `EdgeRejected`, and `10e6 USDC.e` moves to the Hunter wallet |
| E6 | 2 | `proposeEdge` then `activateEdge` (clean pair) | `EdgeActivated` at least `warmupPeriod` after `EdgeProposed`, with `askYesB + askNoA >= 0.92e6` |
| E7 | 2 | `splitPosition` twice, or CLOB buys moved to the EOA | The trader EOA holds `10e6` of `YES(B)` and of `NO(A)` |
| E8 | 2 | `strip` | `Stripped` with `amount = 10e6`. `advanceUsdc` equals the Section 3.4 formula evaluated at the block timestamp, and equals the `USDC.e` transfer to the trader |
| E9 | 2 | Second `strip`, then `fillUnwind` | `UnwindFilled`. The transaction sender is the solver, and the trader's nonce on PolygonScan did not change |
| E10 | 2 | Polymarket's own resolution | Two `ConditionResolution` events from adapter `0x65070BE9...` for the two condition ids |
| E11 | 2 | `settleEdge` | `Settled` with values that match Table C2 for the real outcome |
| E12 | 2 | `claimSpread` or Senior `redeem` | The `pSpread` holder is paid if the range hit, and the `sPolyUSDC` share price is above its pre-strip value |

`PolyStripVault.previewStrip(edgeId, amount)` is a view function that returns `(advanceUsdc, discount, feeUsdc)`. It lets a reviewer reproduce row E8 with one `cast call` at the strip's block.

### 9.8 Go or No-Go Gates Before the Mainnet Deploy
The deploy at M3 goes ahead only when every line is true.

1. All L1, L2 and L3 tests pass on the commit being deployed, and the coverage and static analysis limits of Section 9.5 hold.
2. The full demo sequence (rows E1 to E12) has run end to end on an Anvil fork using the same `forge script` files, with forced resolution in place of row E10.
3. The deployed bytecode holds the sandbox values of Section 3.6: `50e6` deposit cap and `5e6` bonds.
4. The deployer, `quoteSigner` and `rulingSigner` are three fresh keys that hold only gas money and the demo funds. No key or `.env` file is in git history.
5. A pause drill passed on the fork: `pause()` blocks `strip`, and every exit path still works.
6. The team has checked the day's ladder for the pair to strip and written down both condition ids, both question ids and the expected resolution time.

### 9.9 Prepared Judge Q&A Responses
1. **"Why strip thresholds instead of buying Polymarket's NegRisk range brackets?"**
   For one `$100` bracket near the current price, the native bracket is often the better buy, and we say so. In the kickoff snapshot the `$1,600 to $1,700` bracket asked `$0.15` while the stripped pair cost `$0.17`. PolyStrip wins in three cases (live numbers in Section 2.5). First, wide or custom ranges: the four-bracket range `$1,300 to $1,700` cost `$1.02` in brackets, because the buyer crosses four spreads, against `$0.94` stripped across two. Second, traders who already hold both legs, such as market makers and arbitrageurs, get about `$1.00` per pair back today without placing any trade. Third, implication pairs that sit in different events have no bracket at all, and NegRisk cannot net them. The ladder also traded `5.8x` the bracket event's volume on the day we measured.
2. **"Why are AI agents needed instead of a regular script?"**
   Polymarket V1 stores resolution rules as unstructured English `ancillaryData` prose on `UmaCtfAdapter`. Reading legal fine print across 255,000+ contracts to discover links and catch timestamp, touch-vs-close, or cancellation loopholes requires natural-language reasoning backed by real bonds. (And we openly state that `ExitSolverAgent` is an algorithmic bot, not an LLM.)
3. **"Doesn't requiring a bond lock just as much capital as you unlock?"**
   No. We use fixed O(1) Proposal Bonds (`$500` in production) for warmup policing, not 1:1 per-edge collateral bonds. The `85/15` `TranchedCreditVault` (`sPolyUSDC` / `jPolyUSDC`) matches passive yield savers with active 7x range traders at 1:1 external capital.
4. **"Why did you deploy two `IRuleArbitrator` adapters on Polygon Mainnet?"**
   Polygon's real `OptimisticOracleV3` (`0x5953...`) enforces a `$500 USDC.e` minimum bond, a UMA vote on disputes that takes 48 to 72 hours or longer, and a permanent `$250` `finalFee` burn. `UmaOov3Arbitrator` handles production vaults (its oracle calls were proven in a fork run), while `FastChallengeArbitrator` backs our `$50`-capped live demo sandbox so judges can inspect real `$5 USDC.e` slashing on PolygonScan.
5. **"How do leveraged `pSpread` holders exit early if Polymarket's CLOB is `onlyOperator`?"**
   Traders sign a gasless EIP-712 `IntentUnwind`. Algorithmic Exit Solver Agents front `$1.00 USDC.e` onchain, unwrap the raw CTF shares atomically, pay `minUsdcOut` (accounting for Polymarket's live `C * feeRate * p * (1 - p)` taker fee or `0%` maker fee), and offload on Polymarket's CLOB.
6. **"Is `7.2x` real?"**
   It is one point on a curve. Efficiency is `c / (c - a)`, where `c` is the pair cost and `a` is the advance. On the live December 4 ladder it ran from `2.8x` for a range around the current price to `22x` for a far range, and `6.9x` for `$1,600 to $1,700` (Section 2.1). The app shows the number for the pair being stripped.
7. **"What can your team's keys do?"**
   Pause new strips and new deposits, and tune the rate and fee inside fixed ranges. They cannot pause exits, move funds, or upgrade a contract. One key signs the price check used at activation, and in the demo sandbox one key rules on disputes, bounded by a `$50` onchain deposit cap (Section 5.4).
8. **"What if an edge turns out to be wrong after it is active?"**
   Anyone can freeze it by posting a bond, which stops new strips while the arbitrator rules and leaves every exit open. If the pair still resolves badly, the Junior Tranche takes the loss first. Each edge's cap is limited to the Junior Tranche's size in production, so one fully wrong edge cannot reach Senior savers (Section 3.5).
9. **"How do you know your tests reflect the real Polymarket contracts?"**
   The fork tests run against Polygon state at a pinned block. We forced a one-sided 50/50 on two real December 4 ETH markets and the real CTF paid exactly `$5.00` on 10 pairs, as the spec predicts. The same run showed that UMA's Polygon oracle no longer accepts the `ASSERT_TRUTH` identifier, which we fixed before writing the arbitrator (Section 9.4).

---

## Appendix A. Evidence Ledger
Every outside fact this PRD relies on, with how it was checked. "Onchain" means a read call at Polygon block `98,393,649`. "Fork run" means a Foundry test on a fork of that block. "Snapshot" means the Gamma API read at kickoff. Rows marked "Not verified" must not be stated to judges as fact.

| # | Claim | Status | Source or re-check |
| --- | --- | --- | --- |
| A1 | Every address in Section 5.1 is a live contract | Verified onchain | `cast code <address>` |
| A2 | OOv3 minimum bond `$500`, liveness `7200 s`, half of one bond kept on a dispute | Verified onchain | Appendix B2 |
| A3 | UMA final fee for `USDC.e` is `$250` | Verified onchain | Appendix B2 |
| A4 | `ASSERT_TRUTH` is rejected and `ASSERT_TRUTH2` is accepted on Polygon | Verified onchain and by fork run | Appendix B2, recipe 6, `docs.uma.xyz/developers/optimistic-oracle-v3/assert_truth-deprecation` |
| A5 | A lost dispute costs `$500`, the winner nets `$250`, the Store keeps `$250` | Verified by fork run | Recipe 6 |
| A6 | Live daily ETH markets are V1, use `USDC.e` collateral, and their oracle is adapter `0x65070BE9...` | Verified onchain | Position id and condition id derivations (Appendix B) |
| A7 | Daily ETH rule template, `$250` proposal bond, `600 s` liveness | Verified onchain | `questions(questionID)` |
| A8 | `redeemPositions` burns the caller's whole balance and a 50/50 is `[1,1]` over `2` | Verified by fork run and in source | Recipes 2 and 3, `gnosis/conditional-tokens-contracts` at `eeefca6` |
| A9 | Neg risk conditions use `NegRiskAdapter` as oracle and `WCOL` as collateral | Verified onchain | Section 5.2, module 1 |
| A10 | Hourly ETH markets and the Dec 8 and Dec 9 daily ladders are V2 and absent from the V1 CTF | Verified onchain and by snapshot | `getOutcomeSlotCount` returns `0`; Gamma `version` field |
| A11 | New crypto markets use Protocol V2 from Dec 1, 2026, 2:00 PM EST | Official source | Polymarket changelog, entry of Dec 1, 2026 |
| A12 | Ladder and bracket prices, liquidity, volume, tick size, `orderMinSize`, `feeSchedule` | Snapshot | Re-pull on demo day. Prices move. |
| A13 | ETH spot `$1,522.38` | Coinbase spot price API, kickoff snapshot | Re-pull on demo day |
| A14 | Resolution base rates in Section 2.2 | Measured | `eth_getLogs` over blocks `96,665,000` to `98,393,000`, joined to Gamma ladders by condition id |
| A15 | Taker fee formula, rates, and the Nov 20, 2026 start | Official source | `docs.polymarket.com/trading/fees` |
| A16 | `GET /market-clarifications`, launched Nov 25, 2026 | Official source | `docs.polymarket.com/api-reference/markets/list-market-clarifications` |
| A17 | The relayer relays only to Polymarket contracts and an unpublished allowlist since Nov 11, 2026 | Official source | Polymarket changelog |
| A18 | Exchange matching is operator-only | Official source | `Polymarket/ctf-exchange-v2` README |
| A19 | The adapter resets a question on the first dispute, and an admin can resolve manually after a one-hour safety period | Verified in source and onchain | `Polymarket/uma-ctf-adapter` `main` at `8b76cc9`; `SAFETY_PERIOD() = 3600` |
| A20 | Managed OO: allowlisted proposers, resolver-only `settle` | Verified in source and by simulation | `UMAprotocol/managed-oracle` at `24a5930`; simulation at block `98,394,189` |
| A21 | A UMA vote returns a result in 48 to 72 hours | Official source | `docs.uma.xyz/protocol-overview/how-does-umas-oracle-work` |
| A22 | Paper `arXiv:2610.23517`, v4 figures | Official source (v4) | `arxiv.org/abs/2610.23517` |
| A23 | Paper `arXiv:2508.03474` figures | Official source | `arxiv.org/abs/2508.03474` |
| A24 | Token Engineering Labs topic and the "roughly 9.5x" quote | Official source | Section 2.2 |
| A25 | Gondor beta terms (50% LTV, 77% threshold, bid or TWAP oracle) | Gondor's own posts of Dec 2025 and Jul 2026 | `x.com/gondorfi/status/1998754620416344483` |
| A26 | PredMart terms (4x, 400+ markets) | Vendor's own site | Not independently checked |
| A27 | OddsFlow, Cumulant, and the prior-art sweep | Local copy of the ETHGlobal showcase (19,570 projects) | Keyword and manual review |
| A28 | Event dates, rules, judging criteria and prizes | Official source | `ethglobal.com/events/agenticmarkets` and `/info/details` |
| A29 | Uniswap v4 Polygon addresses and hook constants | Official source and source code | Uniswap deployments page; `v4-core` at `bea7f6d`; `v4-periphery` at `c6e4754` |
| A30 | OpenZeppelin `ERC4626` default `_decimalsOffset()` is `0` | Verified in source | Tag `v5.7.0` |
| A31 | Gondor is live to the public today | **Not verified** | Its site read "Coming soon" at kickoff |
| A32 | A Polymarket Deposit Wallet can transfer outcome tokens to an EOA | **Not verified** | No Polymarket document covers it |
| A33 | "Hit Price" markets are V2 and lack onchain rule text | **Not verified** | Section 2.6, point 5 |
| A34 | The collateral offramp is live for `USDC.e` and paused for native `USDC` | **Not verified** | Docs say only that admins can pause per asset |
| A35 | Time for a UMA vote result to reach Polygon | **Not verified** | The Polygon oracle `0x90326E769C9371AFd379eAB03Bbd3c4d4ca4e783` is an unidentified proxy |
| A36 | Which token is the CTF collateral | Polymarket's docs disagree with the chain | One docs page names `pUSD`. Onchain, live V1 daily markets use `USDC.e` (A6). Trust the chain. |

---

## Appendix B. Fork Fixtures and Preflight Commands

### B1. Fixtures (read at block `98,393,649`, all unresolved at that block)

| Use | Market | `conditionId` | `questionID` |
| --- | --- | --- | --- |
| Leg `B` (lower strike) | Will the price of Ethereum be above `$1,600` on December 4? | `0x47026710169d42bf8441818f602fb7a22cb2315c0176ac244bfa67b4a29f7327` | `0x3d36b89b7c81379bb1e98b90248eb9fe19d9e35bc74a31d8f35114acaf7920db` |
| Middle strike | Above `$1,700` on December 4 | `0xaa351d6332dc6833e13c64a78b6fea1872e8af06eb1cd31f5db5575529e57aba` | `0x73baf14d38c39cb7858def7ad480134539dabfc3ba5ff34af98aa04610b6104f` |
| Leg `A` (higher strike) | Above `$1,800` on December 4 | `0x6147c5711c6558bbf8accffacdf89710d99016580b91c3eb6c54f17f7fced265` | `0xfd31ff0a2461917f1cc01a2617b184f895a6ffed3b7fad0f89353eef6fad80cb` |
| `DATE_MISMATCH` trap leg | Above `$1,800` on December 5 | `0x526588bc402782c0a274ba3c78b32a2a9116598689bb1794ff5d46deea6afec4` | `0x776b225c49c83372fc093499adfb5220046cdb92035d0e19e28f40215b55c365` |
| Rejected `version: "v2"` market | Ethereum above 1,550 on December 3, 7AM ET? | `0x019e64dcc06c8600f791f0420cb628ef36000000000000000000000000000000` | none (Gamma returns `null`) |

All four V1 markets use adapter `0x65070BE91477460D8A7AeEb94ef92fe056C2f2A7`. Position ids are derived onchain: `getPositionId(USDC.e, getCollectionId(0x0, conditionId, indexSet))` with index set `1` for `YES` and `2` for `NO`.

### B1b. Live Unresolved Polygon Mainnet V1 Markets (Verified Onchain at Block `98,499,420`, Dec 5, 2026)
Because the Dec 4 ladder resolved onchain (`payoutDenominator == 1`), live Polygon Mainnet (`Chain ID 137`) deployments use the active unresolved Dec 5, Dec 6, and Dec 7 V1 daily ETH ladders on the same `UmaCtfAdapter` (`0x65070BE91477460D8A7AeEb94ef92fe056C2f2A7`, `USDC.e` collateral, `outcomeSlotCount == 2`, `payoutDenominator == 0`):

| Use | Market | `conditionId` | `questionID` | Close (UTC) |
| --- | --- | --- | --- | --- |
| Live Dec 6 Leg `B` (lower strike) | Above `$1,400` on December 6 | `0x1f2a67436ea46430faa92161495a9e35237c6b736e9dfbae41b23aa2827d1b5a` | `0xee5050c62e868f0ba440e1b596bad35df134b1fe91246853416c89db57cf4728` | `2026-12-06T17:00:00Z` |
| Live Dec 6 Leg `A` (higher strike) | Above `$1,500` on December 6 | `0xdd245aa5fdf37ca5de103efa5b957a4b4219114f1c6f96f8365d1791c3521dd5` | `0xc2dc1033541479c09e4f84f61bcb0d94eac19dc6c0a7fd76a4429b507d461484` | `2026-12-06T17:00:00Z` |
| Live Dec 6 upper strike | Above `$1,600` on December 6 | `0x645a1eb66f092d84ca68f136686be18e97cd939ca8b21ef83c6a0fc6fd4d6f86` | `0x83d583ef529190f205e338186117177581d5334b64b1f016b5132b798c814f9d` | `2026-12-06T17:00:00Z` |
| Live Beat 1 `DATE_MISMATCH` trap leg | Above `$1,500` on December 7 (paired with Dec 6 `$1,400`) | `0xea7d542c52fc0bce61136ff70c27939d7b8b501d02e9d32a3c2b21c75e53dd42` | `0xc8598cb04001ccddc987e4f24683762e34907a90657b98a4050f2d37e01057a9` | `2026-12-07T17:00:00Z` |
| Live Dec 7 Leg `B` (finalist demo) | Above `$1,400` on December 7 | `0xce98e0a586b5cd136db7f89e84fcb0b952d9ea266b058d7c856d6bdb5c95e0b1` | `0x5d10218be70f7d7202415ba2709d6a4b5555cd26d0cae057c57d828f01346d49` | `2026-12-07T17:00:00Z` |
| Live Dec 7 upper strike | Above `$1,600` on December 7 | `0x6a90c881a5b260dff1c813cbd1880c63e7f87e7c65bfecd591ba5dee5bbaa842` | `0x5ca983bdbc26adf0627f6b0f121628d1608494558b4a47eedca3cd9b0e9d0cd1` | `2026-12-07T17:00:00Z` |
| Live Dec 5 early-settlement Leg `B` | Above `$1,400` on December 5 | `0x0f27f35043317a32f7f19f719b348bd07abc9143bfbaf45434e4bc5c9aba0083` | `0x90b28c2a1dd00604b51f6176517c001219847af8e5d2ea95fc6f577ac16d6a89` | `2026-12-05T17:00:00Z` |
| Live Dec 5 early-settlement Leg `A` | Above `$1,500` on December 5 | `0x6e4c5f927f0b75d771cb7249c3703066811015a2b62eb57439686f31176684f8` | `0x56191a4260b003bb1d23ed94f3dd8247661653a86858058a3f7f695c68fca56c` | `2026-12-05T17:00:00Z` |

### B2. Preflight Commands
Run these at M1 and again right before the Mainnet deploy. Each line shows the value read at M1. A different value means a dependency changed and the PRD needs a second look.

```bash
export ETH_RPC_URL=<your Polygon RPC>
USDCE=0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174
CTF=0x4D97DCd97eC945f40cF65F87097ACe5EA0476045
OOV3=0x5953f2538F613E05bAED8A5AeFa8e6622467AD3D
ADAPTER=0x65070BE91477460D8A7AeEb94ef92fe056C2f2A7
WHITELIST=0x2271a5E74eA8A29764ab10523575b41AA52455f0
QID_B=0x3d36b89b7c81379bb1e98b90248eb9fe19d9e35bc74a31d8f35114acaf7920db

cast chain-id                                                              # 137
cast call $OOV3 "getMinimumBond(address)(uint256)" $USDCE                  # 500000000
cast call $OOV3 "defaultLiveness()(uint64)"                                # 7200
cast call $OOV3 "burnedBondPercentage()(uint256)"                          # 500000000000000000
cast call 0xE58480CA74f1A819faFd777BEDED4E2D5629943d "computeFinalFee(address)(uint256)" $USDCE   # 250000000
cast call $WHITELIST "isIdentifierSupported(bytes32)(bool)" $(cast format-bytes32-string ASSERT_TRUTH2)   # true
cast call $WHITELIST "isIdentifierSupported(bytes32)(bool)" $(cast format-bytes32-string ASSERT_TRUTH)    # false
cast call $ADAPTER "ctf()(address)"                                        # 0x4D97DCd97eC945f40cF65F87097ACe5EA0476045
cast call $ADAPTER "optimisticOracle()(address)"                           # 0x2C0367a9DB231dDeBd88a94b4f6461a6e47C58B1
cast call $CTF "getConditionId(address,bytes32,uint256)(bytes32)" $ADAPTER $QID_B 2   # 0x47026710...f7327
cast call $CTF "getOutcomeSlotCount(bytes32)(uint256)" 0x47026710169d42bf8441818f602fb7a22cb2315c0176ac244bfa67b4a29f7327   # 2
cast call $CTF "getOutcomeSlotCount(bytes32)(uint256)" 0x019e64dcc06c8600f791f0420cb628ef36000000000000000000000000000000   # 0
cast call $ADAPTER "questions(bytes32)(uint256,uint256,uint256,uint256,uint256,bool,bool,bool,bool,address,address,bytes)" $QID_B
#   third value (proposalBond) 250000000, fourth (liveness) 600, tenth (rewardToken) = USDC.e, last = ancillaryData bytes
cast call $ADAPTER "getUpdates(bytes32,address)((uint256,bytes)[])" $QID_B 0xAC9930b2AE455a671b62dE86876A7e8587825294   # [] (no clarification posted)
```

---

## Appendix C. Golden Test Vectors
Computed with integer math from the Section 3 formulas (`r_annual = 1e17`, `feeBps = 25`, split `70 / 20 / 10`). All values are 6-decimal `USDC.e` units.

### C1. Strip Pricing and Revenue Split

| `amount` | `dt` (seconds) | `discount` | `feeUsdc` | `advanceUsdc` | Revenue | Senior | Junior | Proposer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `5_000_000` | `86_400` | `1_370` | `12_500` | `4_986_130` | `13_870` | `9_709` | `2_774` | `1_387` |
| `5_000_000` | `172_800` | `2_740` | `12_500` | `4_984_760` | `15_240` | `10_668` | `3_048` | `1_524` |
| `5_000_000` | `259_200` | `4_110` | `12_500` | `4_983_390` | `16_610` | `11_627` | `3_322` | `1_661` |
| `5_000_000` | `777_600` | `12_329` | `12_500` | `4_975_171` | `24_829` | `17_382` | `4_965` | `2_482` |
| `10_000_000` | `86_400` | `2_740` | `25_000` | `9_972_260` | `27_740` | `19_418` | `5_548` | `2_774` |
| `10_000_000` | `172_800` | `5_480` | `25_000` | `9_969_520` | `30_480` | `21_336` | `6_096` | `3_048` |
| `10_000_000` | `187_200` | `5_937` | `25_000` | `9_969_063` | `30_937` | `21_657` | `6_187` | `3_093` |
| `10_000_000` | `259_200` | `8_220` | `25_000` | `9_966_780` | `33_220` | `23_254` | `6_644` | `3_322` |
| `10_000_000` | `777_600` | `24_658` | `25_000` | `9_950_342` | `49_658` | `34_762` | `9_931` | `4_965` |
| `10_000_001` | `86_400` | `2_740` | `25_001` | `9_972_260` | `27_741` | `19_419` | `5_548` | `2_774` |
| `10_000_001` | `172_800` | `5_480` | `25_001` | `9_969_520` | `30_481` | `21_337` | `6_096` | `3_048` |
| `10_000_001` | `259_200` | `8_220` | `25_001` | `9_966_780` | `33_221` | `23_255` | `6_644` | `3_322` |
| `10_000_001` | `777_600` | `24_658` | `25_001` | `9_950_342` | `49_659` | `34_763` | `9_931` | `4_965` |
| `1_000_000_000` | `86_400` | `273_973` | `2_500_000` | `997_226_027` | `2_773_973` | `1_941_782` | `554_794` | `277_397` |
| `1_000_000_000` | `172_800` | `547_946` | `2_500_000` | `996_952_054` | `3_047_946` | `2_133_563` | `609_589` | `304_794` |
| `1_000_000_000` | `259_200` | `821_918` | `2_500_000` | `996_678_082` | `3_321_918` | `2_325_344` | `664_383` | `332_191` |
| `1_000_000_000` | `777_600` | `2_465_754` | `2_500_000` | `995_034_246` | `4_965_754` | `3_476_029` | `993_150` | `496_575` |

The `10_000_001` rows show the rounding rule: the extra unit of par goes to the fee, so the advance does not rise.

### C2. Settlement for `amount = 10_000_000` (10 pairs)

| State `(A, B)` | `payoutNumerators` of `A` | `payoutNumerators` of `B` | `YES(B)` pays | `NO(A)` pays | `P_realized` | `seniorPayout` | `juniorShortfall` | `spreadPayout` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `(0, 0)` | `[0,1]` | `[0,1]` | `0` | `10_000_000` | `10_000_000` | `10_000_000` | `0` | `0` |
| `(0, 0.5)` | `[0,1]` | `[1,1]` | `5_000_000` | `10_000_000` | `15_000_000` | `10_000_000` | `0` | `5_000_000` |
| `(0, 1)` | `[0,1]` | `[1,0]` | `10_000_000` | `10_000_000` | `20_000_000` | `10_000_000` | `0` | `10_000_000` |
| `(0.5, 0)` | `[1,1]` | `[0,1]` | `0` | `5_000_000` | `5_000_000` | `5_000_000` | `5_000_000` | `0` |
| `(0.5, 0.5)` | `[1,1]` | `[1,1]` | `5_000_000` | `5_000_000` | `10_000_000` | `10_000_000` | `0` | `0` |
| `(0.5, 1)` | `[1,1]` | `[1,0]` | `10_000_000` | `5_000_000` | `15_000_000` | `10_000_000` | `0` | `5_000_000` |
| `(1, 0)` | `[1,0]` | `[0,1]` | `0` | `0` | `0` | `0` | `10_000_000` | `0` |
| `(1, 0.5)` | `[1,0]` | `[1,1]` | `5_000_000` | `0` | `5_000_000` | `5_000_000` | `5_000_000` | `0` |
| `(1, 1)` | `[1,0]` | `[1,0]` | `10_000_000` | `0` | `10_000_000` | `10_000_000` | `0` | `0` |

`seniorPayout` here is what the pair itself pays toward the floor. The Junior Tranche then adds `juniorShortfall`, so Senior books the full `10_000_000` while `juniorAssets` lasts.

### C3. Polymarket Taker Fee (Exit Solver Agent)
Formula from the live `feeSchedule` on the daily ETH markets (`rate: 0.01`, `exponent: 1`, `takerOnly: true`): `fee = shares * rate * p * (1 - p)`, in dollars, where `p` is the fill price.

| Shares | Fill price `p` | Fee |
| --- | --- | --- |
| `10` | `0.50` | `$0.02500` (the maximum for this size) |
| `10` | `0.19` | `$0.01539` |
| `10` | `0.946` | `$0.00511` |
| `10` | `0.99` | `$0.00099` |
| `100` | `0.20` | `$0.16000` |

---

## Appendix D. Open Decisions
Each item below has a default, so nobody is blocked, but each is the team's call and has not been agreed yet.

| ID | Decision | Default written into this PRD | Why it matters |
| --- | --- | --- | --- |
| OD-1 | Is `NegRiskPositionAdapter` part of the core build (M2)? | No. Move it to a stretch goal. | Neg risk markets derive condition ids from `NegRiskAdapter` and use `WCOL` collateral (Section 5.2). The demo never touches them. |
| OD-2 | How long is the warmup? | `2 hours` in production, `5 minutes` in the demo sandbox. | A short sandbox warmup keeps Beat 1 inside one recording session. |
| OD-3 | Can an edge be challenged after activation? | Yes, through `freezeEdge()` (Section 4.5). | Without it, a rule clarification after activation has no onchain response. It adds one function and two states. |
| OD-4 | How does the Senior share price recognize revenue? | Cost basis in the demo, linear accrual in production (Section 3.5). | Cost basis is simple but lets a late depositor share revenue at settlement. |
| OD-5 | Who gets an edge's revenue when that edge settles with a shortfall? | Senior gets all of it. The proposer and Junior shares are forfeited. | It ties the proposer's fee to the edge actually paying. |
| OD-6 | When does the proposer get the bond back? | At `SETTLED` or `REJECTED`. The bond goes to the Junior Tranche if the edge settles in state `(1, 0)`, which the payout vectors prove onchain. | Holding the bond keeps the proposer exposed for the edge's whole life at no extra capital cost. |
| OD-7 | Does `strip()` take a `minUsdcOut` argument? | Yes. | It changes the function signature in Section 5.2. |
| OD-8 | Which language model runs the Discovery and Hunter agents? | Not chosen. The Section 9.6 thresholds apply to any model. | Cost, speed and the structured-output format depend on it. |
| OD-9 | Does the headline stay `7.2x`? | The PRD keeps it as the illustrative case and requires the app to show the live number. `README.md` now says "up to 22x" and matches this PRD. | No further action needed. |
| OD-10 | One `quoteSigner` key or a 2-of-3 set? | One key in the demo. | Section 5.4 lists it as a trust assumption. |
| OD-11 | Does the demo include a read-only proof for V2 markets? | No. Address V2 in the Q&A and in Section 2.6 only. | The build window is 72 hours. |
| OD-12 | Which partner prizes does the team select (at most 3)? | Uniswap, and only if the stretch pool ships. | Hedera, Tachi and ENS are already dropped (see the header). ParticleCS (`$1,750`, governed agent accounts) was not assessed. No Polygon prize exists. |
