# <img src="./docs/images/logo.svg" alt="PolyStrip logo" width="44" height="44" valign="middle" /> PolyStrip

> **A cash-stripping protocol for prediction market spreads, policed by adversarial AI agents.**
> Traders unlock the guaranteed `$1.00` floor in linked Polymarket bets: up to **22x** capital efficiency, with **zero** price-based liquidation.

**[Watch the demo video](https://www.youtube.com/watch?v=YhGvxGt_u84)** · **[Open the web app](https://polystrip-protocol.vercel.app/)**

![The PolyStrip app on a Polygon Mainnet fork: the Strip page, where $1.15 per pair puts only $0.15 at risk and $100 stripped pays $654](./docs/images/app-strip.png)

---

## Inspiration: how we came up with it

It started with a question from our team. Some Polymarket bets are logically linked: if ETH finishes above $1,600, it also finishes above $1,500. Buy YES on the lower line and NO on the higher one, and one of them always pays $1.00. So why does that dollar sit frozen until the market ends?

## The problem

Onchain prediction markets moved **$1.8B in the last 7 days** ([DefiLlama](https://defillama.com/protocols/prediction-market), Dec 5, 2026, excluding Kalshi). Yet linked bets lock far more cash than they put at risk.

1. **The capital trap.** Buy `YES > $1,500` and `NO > $1,600` on the [Dec 6 ETH ladder](https://polymarket.com/event/ethereum-above-on-december-6-2026) for $1.10. One leg always wins, so $1.00 comes back no matter what. You risk 10 cents, but you must lock $1.10. Researchers count [over 1M pairs like this](https://arxiv.org/abs/2610.23517) on Polymarket.
2. **Existing fixes fall short.** NegRisk only nets inside one event. Polymarket's Collateral Return only merges YES and NO of the same market. Price-based loans liquidate you on a price wick, even though your $1.00 floor never breaks.
3. **The rules are plain English.** Each market's resolution rules are text that a smart contract can't read. One wrong exchange, time or 50/50 clause breaks the $1.00 floor. A single AI model isn't enough either: only 42.7% of its pairs pass audit ([arXiv 2610.23517](https://arxiv.org/abs/2610.23517), Table 3).

## The solution

PolyStrip is a permissionless cash-stripping protocol for prediction markets. Adversarial agents audit the rules, and a credit vault advances the guaranteed $1.00 floor upfront.

1. **Strip.** A trader deposits the two linked legs, `YES(B) + NO(A)`, into `PolyStripVault`. The credit vault buys the $1.00 floor and pays about $0.997 per pair upfront. The trader keeps `pSpread`, a token that pays the range upside at settlement. There is no loan marked to a price, so nothing can liquidate it.
2. **Audit.** A Discovery agent proposes a linked pair with a $5 bond. The pair first sits in a warmup with a $0 deposit cap. There, a Hunter agent reads the English rules and checks nine kinds of traps, such as a wrong date, data source or time. If the Hunter proves a trap, it wins the proposer's bond, and the pair dies before any saver money enters.
3. **Exit.** Traders exit early by signing a gasless intent, which an Exit Solver agent fills. Savers in the credit vault exit through a Uniswap v4 pool whose fee rises with vault utilization.
4. **Settle.** When Polymarket resolves both markets, a Keeper settles the pair. The credit vault is repaid, and `pSpread` holders claim their upside. If a market resolves 50/50, the Junior tranche absorbs the loss first and Senior savers stay whole.

"Up to 22x" is the top of the live Dec 4 ETH ladder (the $1,700 to $1,800 range). The math is in [docs/protocol.md](./docs/protocol.md) and [PRD.md](./docs/specs/PRD.md) Section 2.1.

## The app

| Rule audit: the Hunter catches a date trap | Stress test: a 45% crash and a 50/50 split |
| --- | --- |
| ![Rule audit page: two Polymarket rules side by side, with the mismatched dates marked and a "Trap: date mismatch" stamp](./docs/images/app-rule-audit.png) | ![Stress test page: a 2x price loan is liquidated while the stripped pSpread is still held, and the junior tranche absorbs a 50/50 shortfall](./docs/images/app-stress-test.png) |

## How it works

```mermaid
flowchart LR
  subgraph PM["Real Polygon Mainnet Contracts (Chain ID 137 · Tested Locally on Fork)"]
    CTF["Gnosis CTF\n0x4D97...6045"]
    UMA["UmaCtfAdapter\n0x6507...2A7"]
    OOV3["UMA OOv3\n0x5953...AD3D"]
    V4PM["Uniswap v4 PoolManager\n0x6736...5cD6"]
  end

  subgraph CORE["PolyStrip Core Contracts"]
    REG["ImplicationRegistry\n(Warmup + EIP-712 Quotes)"]
    ARB["FastChallengeArbitrator\n/ UmaOov3Arbitrator"]
    VAULT["PolyStripVault\n(strip / recombine / settle)"]
    ADAPT["LegacyCtfAdapter\n(Virtualized Redemptions)"]
    CREDIT["TranchedCreditVault\n(sPolyUSDC + jPolyUSDC)"]
    ROUTER["IntentUnwindRouter\n(Gasless EIP-712 + Permit)"]
    HOOK["UtilizationFeeHook\n(Dynamic beforeSwap Fee)"]
  end

  subgraph AGENTS["Autonomous AI Agent Economy"]
    DISC["Discovery Agent"]
    HUNT["Hunter Agent\n(9-Class Trap Auditor)"]
    SOLV["Exit Solver Agent"]
    KEEP["Settlement Keeper"]
  end

  WEB["Next.js Paper-Ledger UI\n(apps/web)"]

  DISC -->|"proposeEdge / activateEdge"| REG
  HUNT -->|"read ancillaryData"| UMA
  HUNT -->|"challengeEdge + witness"| REG
  REG <--> ARB
  ARB -.-> OOV3
  VAULT --> ADAPT --> CTF
  VAULT <--> CREDIT
  ROUTER --> VAULT
  SOLV -->|"fillUnwind"| ROUTER
  KEEP -->|"settleEdge"| VAULT
  HOOK -->|"utilization()"| CREDIT
  V4PM <--> HOOK
  WEB <--> CORE
  WEB <--> AGENTS
```

| Contract | Job |
| --- | --- |
| [`ImplicationRegistry`](./contracts/src/ImplicationRegistry.sol) | Pair proposals, warmup, challenges and signed price quotes |
| [`PolyStripVault`](./contracts/src/PolyStripVault.sol) | `strip`, `recombine` and `settleEdge` |
| [`TranchedCreditVault`](./contracts/src/TranchedCreditVault.sol) | Senior `sPolyUSDC` and Junior `jPolyUSDC` lenders, junior-first losses |
| [`IntentUnwindRouter`](./contracts/src/IntentUnwindRouter.sol) | Gasless early exit (EIP-712 intent + `ERC20Permit`) |
| [`LegacyCtfAdapter`](./contracts/src/adapters/LegacyCtfAdapter.sol) | Per-pair accounting on top of Polymarket's CTF |
| [`FastChallengeArbitrator`](./contracts/src/arbitrators/FastChallengeArbitrator.sol) / [`UmaOov3Arbitrator`](./contracts/src/arbitrators/UmaOov3Arbitrator.sol) | Rulings on rule challenges (fast demo path / UMA in production) |
| [`UtilizationFeeHook`](./contracts/src/hooks/UtilizationFeeHook.sol) | Uniswap v4 dynamic swap fee for the savers' exit pool |

The agents live in [`agents/polystrip-agents`](./agents/polystrip-agents), and the web app in [`apps/web`](./apps/web).

## Build with Uniswap: a dynamic-fee hook on Uniswap v4

We built `UtilizationFeeHook`, a Uniswap v4 hook for the savers' exit pool, `sPolyUSDC / USDC.e`. The pool targets Polygon's live Uniswap v4 `PoolManager` ([`0x6736...5cD6`](https://polygonscan.com/address/0x67366782805870060151383F4BbFF9daB53e5cD6)), and we test it on a Polygon Mainnet fork.

**Why a hook.** Ahead of a big event, stripping can draw most of the credit vault's cash, so savers can't withdraw from the vault itself. The pool gives them an instant exit instead. In `beforeSwap`, the hook reads the vault's live utilization and sets the fee for that swap with `OVERRIDE_FEE_FLAG`, so no keeper has to update it.

| Vault utilization | Swap fee |
| --- | --- |
| 0% to 50% | 0.05% |
| 50% to 85% | Rises in a straight line to 1.00% |
| 85% to 100% | Rises steeply to the 5.00% cap |

LPs earn the most when liquidity is scarce, which pays them for the risk of a run.

**Where to verify the integration:**

| What | Code |
| --- | --- |
| Fee constants and the utilization fee curve | [`UtilizationFeeHook.sol` L27-L63](./contracts/src/hooks/UtilizationFeeHook.sol#L27-L63) |
| `beforeSwap` returns the fee with `OVERRIDE_FEE_FLAG` | [`UtilizationFeeHook.sol` L65-L75](./contracts/src/hooks/UtilizationFeeHook.sol#L65-L75) |
| The vault utilization that the hook reads | [`TranchedCreditVault.sol` L175-L182](./contracts/src/TranchedCreditVault.sol#L175-L182) |
| Hook address mined with `HookMiner`, then the pool initialized and seeded (fork) | [`DeployFork.s.sol` L91-L151](./contracts/script/DeployFork.s.sol#L91-L151) |
| The same for Polygon Mainnet, with liquidity through the v4 `PositionManager` | [`DeployMainnet.s.sol` L226-L341](./contracts/script/DeployMainnet.s.sol#L226-L341) |
| Fork test: the fee rises from 0.05% to 1.00% to 5.00%, with real swaps on Polygon's `PoolManager` | [`UtilizationFeeHook.t.sol` L119-L185](./contracts/test/fork/UtilizationFeeHook.t.sol#L119-L185) |
| The exit swap in the web app | [`V4ExitCard.tsx`](./apps/web/src/components/strip/V4ExitCard.tsx), [`v4-swap/route.ts`](./apps/web/src/app/api/demo/v4-swap/route.ts) and [`v4.ts`](./apps/web/src/lib/v4.ts) |

**Developer feedback:** [`FEEDBACK.md`](./FEEDBACK.md) covers what worked well and four friction points we hit while building the hook.

## AI usage disclosure

PolyStrip is our team's work. We came up with the idea, designed the protocol, and built and tested the product ourselves. AI tools assisted us along the way, so a small team could finish a full product in a 72-hour build. They did not create the project.

**How we built it, and where AI assisted:**

1. **Idea (team):** The idea came from our team: unlock the guaranteed `$1.00` floor that sits frozen inside logically linked prediction market bets.
2. **Problem validation (team, AI-assisted research):** Before writing code, we used AI research agents to gather evidence: onchain volumes, existing fixes (NegRisk, Collateral Return, price-based lending) and their limits. We then ran adversarial AI reviews that tried to argue the problem was not real or not worth solving. We checked the sources ourselves and made the call to build.
3. **Specs and planning (team, AI-assisted drafting):** We designed the protocol, the agent game theory and the demo plan. AI helped draft and review the written specs. Per ETHGlobal rules, every planning artifact is committed here: [PRD.md](./docs/specs/PRD.md), [IMPLEMENTATION_PLAN.md](./docs/specs/IMPLEMENTATION_PLAN.md) and [frontend_handoff.md](./docs/specs/frontend_handoff.md).
4. **Build (team, AI-assisted coding):** We split the work across contracts, agents and the web app, and each of us owned a part. AI coding assistants helped with Solidity scaffolding, Foundry test generation, agent runtime scripts and frontend UI components. We set the architecture, reviewed and tested every change, and verified the flows on a Polygon Mainnet fork.
5. **Pitch and demo (team):** We tell the story and present the demo in our own voices. AI tools helped lay out the slides and add captions to the video.

## Further reading

| Document | What it covers |
| --- | --- |
| [Protocol deep dive](./docs/protocol.md) | Cash-stripping math, a $100 worked example, the junior-first loss waterfall, the agents and the fee curve |
| [Run the demo](./docs/run-the-demo.md) | Setup, the live-market fork, the click-by-click demo, every test suite and gas numbers, and the Mainnet plan |
| [Product spec (PRD)](./docs/specs/PRD.md) | The full protocol spec: research, math, contracts, agent game theory and the test plan |
| [Implementation plan](./docs/specs/IMPLEMENTATION_PLAN.md) | How we planned and built it, phase by phase |
| [Frontend brief](./docs/specs/frontend_handoff.md) | The original brief for the web app (kept as a planning record) |
| [Web app README](./apps/web/README.md) | Web app setup and code layout |
| [Uniswap v4 feedback](./FEEDBACK.md) | What worked and what we would improve in Uniswap v4 |
| [Pitch deck](./pitch/polystrip-pitch.pptx) | The final pitch deck, with sources in the speaker notes |
