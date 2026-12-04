#!/usr/bin/env bash
set -euo pipefail

# Deterministic 9-step PolyStrip E2E demo runner on the local Polygon Anvil Fork (Chain ID 31337).
# Prerequisites:
#   Terminal 1: ./scripts/fork-start.sh
#   Terminal 2: ./scripts/deploy-fork.sh

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

FORK_RPC="${FORK_RPC_URL:-http://127.0.0.1:8545}"
Q_DEC4_1600="0x3d36b89b7c81379bb1e98b90248eb9fe19d9e35bc74a31d8f35114acaf7920db"
Q_DEC4_1800="0xfd31ff0a2461917f1cc01a2617b184f895a6ffed3b7fad0f89353eef6fad80cb"

echo "================================================================"
echo " BEAT 1: Adversarial Rule-Trap Slashing (Warmup \$0-Cap Defense)"
echo "================================================================"
echo "[1/9] Careless Discovery Agent proposes Dec 5 (\$1,800) => Dec 4 (\$1,600) date-trap..."
pnpm --filter @polystrip/agents discovery -- --careless

echo "[2/9] Hunter Agent audits onchain UmaCtfAdapter ancillaryData, disputes & slashes \$5 bond..."
pnpm --filter @polystrip/agents hunter

echo ""
echo "================================================================"
echo " BEAT 2: Clean Pair Strip, Gasless Unwind, Settlement & Claim"
echo "================================================================"
echo "[3/9] Honest Discovery Agent proposes clean Dec 4 (\$1,800 => \$1,600) edge & activates after warmup..."
ACTIVATE_OUT="$(pnpm --filter @polystrip/agents discovery -- --activate)"
echo "$ACTIVATE_OUT"
EDGE_ID="$(echo "$ACTIVATE_OUT" | grep -oE '0x[a-fA-F0-9]{64}' | head -n 1)"
echo "Active clean edgeId: $EDGE_ID"

echo "[4/9] Trader splits 10 USDC.e into Polymarket CTF shares & strips 10 shares via PolyStripVault..."
pnpm --filter @polystrip/agents demo-strip -- "$EDGE_ID" 10000000

echo "[5/9] Exit Solver Agent fills gasless EIP-712 IntentUnwind + ERC20Permit for 4 pSpread..."
pnpm --filter @polystrip/agents solver -- "$EDGE_ID" 4000000

echo "[6/9] Fork-resolving ETH > \$1,800 (Leg A) => NO [0, 1]..."
pnpm --filter @polystrip/agents fork-resolve -- "$Q_DEC4_1800" 0 1

echo "[7/9] Fork-resolving ETH > \$1,600 (Leg B) => YES [1, 0] (Target range hits!)..."
pnpm --filter @polystrip/agents fork-resolve -- "$Q_DEC4_1600" 1 0

echo "[8/9] Settlement Keeper calls settleEdge() to redeem Polymarket CTF & repay TranchedCreditVault..."
pnpm --filter @polystrip/agents keeper -- "$EDGE_ID"

echo "[9/9] Trader calls claimSpread() to collect \$6.00 pSpread winnings..."
pnpm --filter @polystrip/agents demo-strip -- "$EDGE_ID" --claim

echo ""
echo "================================================================"
echo " DEMO COMPLETE! All 9 onchain fork steps succeeded."
echo "================================================================"
