#!/usr/bin/env bash
set -euo pipefail

# PolyStrip 9-step E2E demo on LIVE Polymarket markets, zero cost (no real funds, nothing sent to chain 137).
# Mirrors scripts/demo-run.sh, but on a local Anvil fork of the LATEST Polygon block (chain 31337) with the
# real, unresolved Dec 5/6/7 Polymarket V1 ETH markets (packages/shared/src/fixtures/mainnet-questions.json).
#
# Prerequisites:
#   Terminal 1: ./scripts/live-fork-start.sh
#   Terminal 2: ./scripts/deploy-live-fork.sh && ./scripts/demo-live-run.sh [--real-wallet]
#
# Env:
#   SCENARIO=in|below|above   where ETH lands on Dec 6 (default in: $1,400 < ETH <= $1,500)
#       in    -> leg A (>$1,500) NO [0,1], leg B (>$1,400) YES [1,0]  -> pSpread pays $1
#       below -> leg A NO [0,1],  leg B NO [0,1]                      -> pSpread pays $0
#       above -> leg A YES [1,0], leg B YES [1,0]                     -> pSpread pays $0
#   STRIP_SHARES (default 10), UNWIND_SHARES (default 4)   whole shares
#   --real-wallet   also strip 5 shares from a REAL Polymarket holder's wallet (impersonated on the fork;
#                   skipped gracefully if no suitable holder is found at the fork block)
#
# Runs the agents with the local tsx binary (not `pnpm --filter`, which may trigger an auto-install).

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AGENTS_DIR="$ROOT_DIR/agents/polystrip-agents"
TSX="$AGENTS_DIR/node_modules/.bin/tsx"
FORK_RPC="${FORK_RPC_URL:-http://127.0.0.1:8545}"
DEPLOYMENTS="$ROOT_DIR/packages/shared/src/deployments.live-fork.json"
QUESTIONS="$ROOT_DIR/packages/shared/src/fixtures/mainnet-questions.json"

REAL_WALLET=0
for a in "$@"; do
  case "$a" in
    --real-wallet) REAL_WALLET=1 ;;
    -h|--help) sed -n 2,22p "$0"; exit 0 ;;
    *) echo "Unknown argument: $a" >&2; exit 1 ;;
  esac
done

SCENARIO="${SCENARIO:-in}"
STRIP_SHARES="${STRIP_SHARES:-10}"
UNWIND_SHARES="${UNWIND_SHARES:-4}"
case "$SCENARIO" in
  in)    PAY_A="0 1"; PAY_B="1 0"; SCEN_TEXT='ETH lands in ($1,400, $1,500] on Dec 6: leg A NO, leg B YES' ;;
  below) PAY_A="0 1"; PAY_B="0 1"; SCEN_TEXT='ETH closes <= $1,400 on Dec 6: leg A NO, leg B NO' ;;
  above) PAY_A="1 0"; PAY_B="1 0"; SCEN_TEXT='ETH closes > $1,500 on Dec 6: leg A YES, leg B YES' ;;
  *) echo "SCENARIO must be in|below|above (got $SCENARIO)" >&2; exit 1 ;;
esac

# ---- safety + prerequisites
[ -x "$TSX" ] || { echo "Missing $TSX (agents node_modules). Install deps once, then re-run." >&2; exit 1; }
RPC_CHAIN="$(cast chain-id --rpc-url "$FORK_RPC")"
if [ "$RPC_CHAIN" != "31337" ]; then
  echo "Refusing: $FORK_RPC reports chain $RPC_CHAIN. This demo only runs on the local Anvil fork (31337)." >&2
  exit 1
fi
[ -f "$DEPLOYMENTS" ] || { echo "Missing $DEPLOYMENTS. Run ./scripts/deploy-live-fork.sh first." >&2; exit 1; }
REGISTRY="$(jq -r .implicationRegistry "$DEPLOYMENTS")"
if [ "$(cast code --rpc-url "$FORK_RPC" "$REGISTRY")" = "0x" ]; then
  echo "No contract at $REGISTRY on $FORK_RPC: deployments.live-fork.json is stale. Re-run ./scripts/deploy-live-fork.sh." >&2
  exit 1
fi

# Re-runs: if this fork already has edges, revert to the post-deploy snapshot (same as the UI Reset demo).
EDGE_COUNT="$(cast call --rpc-url "$FORK_RPC" "$REGISTRY" "getEdgeCount()(uint256)" | cut -d' ' -f1)"
SNAP_FILE="$ROOT_DIR/.live-fork-snapshot-id"
if [ "$EDGE_COUNT" != "0" ]; then
  if [ -f "$SNAP_FILE" ] && [ "$(cast rpc --rpc-url "$FORK_RPC" evm_revert "$(tr -d '[:space:]' < "$SNAP_FILE")")" = "true" ]; then
    cast rpc --rpc-url "$FORK_RPC" evm_snapshot | tr -d '"[:space:]' > "$SNAP_FILE"
    echo "Fork already had $EDGE_COUNT edge(s): reverted to the post-deploy snapshot."
  else
    echo "Fork already has $EDGE_COUNT edge(s) and no usable snapshot. Re-run ./scripts/deploy-live-fork.sh." >&2
    exit 1
  fi
fi

export MARKET_SET=live
export FORK_RPC_URL="$FORK_RPC"
unset CHAIN_ID

agent() { (cd "$AGENTS_DIR" && "$TSX" "src/$1.ts" "${@:2}"); }
jfield() { { grep -E "\"action\":\"$1\"" || true; } | tail -n 1 | jq -r "$2"; }
usd() { awk -v v="$1" 'BEGIN { printf "$%.4f", v / 1e6 }'; }

FORK_BLOCK="$(jq -r .forkBlock "$DEPLOYMENTS")"
USDC_E="$(jq -r .usdcE "$DEPLOYMENTS")"
TRADER="$(jq -r .trader "$DEPLOYMENTS")"
VAULT="$(jq -r .polyStripVault "$DEPLOYMENTS")"
Q_A="$(jq -r '.markets[] | select(.id=="eth-dec6-1500") | .questionId' "$QUESTIONS")"
Q_B="$(jq -r '.markets[] | select(.id=="eth-dec6-1400") | .questionId' "$QUESTIONS")"
STRIP_AMT=$((STRIP_SHARES * 1000000))
UNWIND_AMT=$((UNWIND_SHARES * 1000000))

echo "================================================================"
echo " Live-market local demo: fork of Polygon Mainnet @ block $FORK_BLOCK"
echo " chain 31337 · Anvil demo keys · no real funds · nothing sent to chain 137"
echo " Scenario: $SCEN_TEXT"
echo "================================================================"
echo ""
echo "================================================================"
echo " BEAT 1: Adversarial Rule-Trap Slashing"
echo "================================================================"
echo "[1/9] Careless Discovery Agent proposes Dec 7 (\$1,500) => Dec 6 (\$1,400) DATE_MISMATCH trap..."
agent discovery --careless

echo "[2/9] Hunter Agent audits live UmaCtfAdapter ancillaryData, disputes & slashes the \$5 bond..."
HUNT_OUT="$(agent hunter)"
echo "$HUNT_OUT"
echo "$HUNT_OUT" | grep -q '"action":"slash_settled"' || { echo "Hunter did not slash the trap edge." >&2; exit 1; }

echo ""
echo "================================================================"
echo " BEAT 2: Clean Pair Strip, Gasless Unwind, Settlement & Claim"
echo "================================================================"
echo "[3/9] Honest Discovery Agent proposes clean Dec 6 (\$1,500 => \$1,400) edge, activates with LIVE Polymarket asks..."
ACTIVATE_OUT="$(agent discovery --activate)"
echo "$ACTIVATE_OUT"
EDGE_ID="$(echo "$ACTIVATE_OUT" | jfield activate_edge .edgeId)"
[ -n "$EDGE_ID" ] && [ "$EDGE_ID" != "null" ] || { echo "Clean edge was not activated (already used on this fork? run Reset or redeploy)." >&2; exit 1; }
ASK_YES_B="$(echo "$ACTIVATE_OUT" | jfield quote .askYesB)"
ASK_NO_A="$(echo "$ACTIVATE_OUT" | jfield quote .askNoA)"
QUOTE_ORIGIN="$(echo "$ACTIVATE_OUT" | jfield quote .origin)"
CAP="$(echo "$ACTIVATE_OUT" | jfield activate_edge .maxCapacityUsdc)"
echo "Active clean edgeId: $EDGE_ID"

echo "[4/9] Trader splits $STRIP_SHARES USDC.e per leg into Polymarket CTF shares & strips $STRIP_SHARES shares via PolyStripVault..."
STRIP_OUT="$(agent demo-strip "$EDGE_ID" "$STRIP_AMT")"
echo "$STRIP_OUT"
ADVANCE="$(echo "$STRIP_OUT" | jfield strip .advanceUsdc)"

RW_SUMMARY="not run (pass --real-wallet)"
if [ "$REAL_WALLET" = "1" ]; then
  echo "[4b]  Real Polymarket holder strips 5 shares from their own wallet (owner EOA impersonated on the fork)..."
  if RW_OUT="$(agent real-wallet-strip "$EDGE_ID" 5000000)"; then
    echo "$RW_OUT"
    if echo "$RW_OUT" | grep -q '"action":"strip"'; then
      RW_SUMMARY="$(echo "$RW_OUT" | jfield strip '"\(.walletType) \(.wallet): +\(.pSpreadReceived|tonumber/1e6) pSpread, +\(.advanceUsdc|tonumber/1e6) USDC.e advance"')"
    else
      RW_SUMMARY="skipped: $(echo "$RW_OUT" | jfield skipped_no_holder .reason)"
    fi
  else
    RW_SUMMARY="failed (see output above); demo continues"
  fi
fi

echo "[5/9] Exit Solver Agent prices from LIVE Polymarket bids and fills a gasless EIP-712 unwind of $UNWIND_SHARES pSpread..."
SOLVER_OUT="$(agent solver "$EDGE_ID" "$UNWIND_AMT")"
echo "$SOLVER_OUT"
UNWIND_PAID="$(echo "$SOLVER_OUT" | jfield fill_unwind .usdcToTrader)"
BID_YES_B="$(echo "$SOLVER_OUT" | jfield quote_unwind .bidYesB)"
BID_NO_A="$(echo "$SOLVER_OUT" | jfield quote_unwind .bidNoA)"
BID_ORIGIN="$(echo "$SOLVER_OUT" | jfield quote_unwind .quoteOrigin)"
[ -n "$UNWIND_PAID" ] && [ "$UNWIND_PAID" != "null" ] || { echo "Solver did not fill the unwind." >&2; exit 1; }

echo "[6/9] Fork-resolving Dec 6 ETH > \$1,500 (leg A) => [${PAY_A// /, }] ..."
agent fork-resolve "$Q_A" $PAY_A

echo "[7/9] Fork-resolving Dec 6 ETH > \$1,400 (leg B) => [${PAY_B// /, }] ..."
agent fork-resolve "$Q_B" $PAY_B

echo "[8/9] Settlement Keeper calls settleEdge() to redeem Polymarket CTF & repay TranchedCreditVault..."
agent keeper

echo "[9/9] Trader calls claimSpread() to collect pSpread winnings..."
BAL0="$(cast call --rpc-url "$FORK_RPC" "$USDC_E" "balanceOf(address)(uint256)" "$TRADER" | cut -d' ' -f1)"
CLAIM_OUT="$(agent demo-strip "$EDGE_ID" --claim)"
echo "$CLAIM_OUT"
BAL1="$(cast call --rpc-url "$FORK_RPC" "$USDC_E" "balanceOf(address)(uint256)" "$TRADER" | cut -d' ' -f1)"
CLAIMED_SPREAD="$(echo "$CLAIM_OUT" | jfield claim_spread .amount)"
[ -n "$CLAIMED_SPREAD" ] && [ "$CLAIMED_SPREAD" != "null" ] || CLAIMED_SPREAD=0
CLAIM_USDC=$((BAL1 - BAL0))

PAIR_COST=$((ASK_YES_B + ASK_NO_A))
echo ""
echo "================================================================"
echo " DEMO COMPLETE! All 9 steps succeeded on live Polymarket markets."
echo "================================================================"
echo " Fork                : Polygon Mainnet @ block $FORK_BLOCK (local chain 31337, no real funds)"
echo " Clean edge          : ETH > \$1,500 (Dec 6) => ETH > \$1,400 (Dec 6)  $EDGE_ID"
echo " Activation quote    : askYes(B) $(usd "$ASK_YES_B") + askNo(A) $(usd "$ASK_NO_A") = pair cost $(usd "$PAIR_COST")/share  [$QUOTE_ORIGIN]"
echo " Edge capacity       : $(usd "$CAP")"
echo " Strip               : $STRIP_SHARES shares -> advance $(usd "$ADVANCE") USDC.e + $STRIP_SHARES pSpread"
echo " Real-wallet strip   : $RW_SUMMARY"
echo " Unwind (solver)     : $UNWIND_SHARES pSpread -> $(usd "$UNWIND_PAID") USDC.e (bids yes(B) $(usd "$BID_YES_B"), no(A) $(usd "$BID_NO_A") [$BID_ORIGIN])"
echo " Resolution          : $SCEN_TEXT"
echo " Claim               : $(usd "$CLAIMED_SPREAD") pSpread -> $(usd "$CLAIM_USDC") USDC.e"
echo "================================================================"
