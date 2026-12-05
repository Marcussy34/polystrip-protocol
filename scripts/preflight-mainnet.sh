#!/usr/bin/env bash
# PolyStrip Polygon Mainnet preflight (PRD Appendix B2). Read-only: only eth_call / eth_getCode / eth_chainId.
#
# RPC resolution: $PREFLIGHT_RPC > $POLYGON_RPC_URL > $POLYGON_ARCHIVE_RPC (from repo .env).
# The RPC URL is never printed (it usually embeds an API key).
#
# Exit code: 0 if every hard check PASSes, 1 if any FAIL. WARN lines never fail the run.
set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -z "${PREFLIGHT_RPC:-}" ] && [ -z "${POLYGON_RPC_URL:-}" ] && [ -f "$ROOT_DIR/.env" ]; then
  # Only pull POLYGON_ARCHIVE_RPC out of .env (never import Anvil keys into this shell)
  POLYGON_ARCHIVE_RPC="$(grep -E '^POLYGON_ARCHIVE_RPC=' "$ROOT_DIR/.env" | tail -1 | cut -d= -f2- | tr -d '"'"'")"
fi
RPC="${PREFLIGHT_RPC:-${POLYGON_RPC_URL:-${POLYGON_ARCHIVE_RPC:-}}}"
if [ -z "$RPC" ]; then
  echo "FAIL  no RPC: set POLYGON_RPC_URL (or POLYGON_ARCHIVE_RPC in .env)"
  exit 1
fi

FIXTURE="$ROOT_DIR/packages/shared/src/fixtures/mainnet-questions.json"
USDCE=0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174
CTF=0x4D97DCd97eC945f40cF65F87097ACe5EA0476045
OOV3=0x5953f2538F613E05bAED8A5AeFa8e6622467AD3D
ADAPTER=0x65070BE91477460D8A7AeEb94ef92fe056C2f2A7
WHITELIST=0x2271a5E74eA8A29764ab10523575b41AA52455f0
POOL_MANAGER=0x67366782805870060151383F4BbFF9daB53e5cD6
CREATE2_DEPLOYER=0x4e59b44847b379578588920cA78FbF26c0B4956C
V4_POSITION_MANAGER=0x1Ec2eBf4F37E7363FDfe3551602425af0B3ceef9   # must match DeployMainnet.s.sol
PERMIT2=0x000000000022D473030F116dDEE9F6B43aC78BA3

FAILS=0
WARNS=0
pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; FAILS=$((FAILS + 1)); }
warn() { echo "WARN  $*"; WARNS=$((WARNS + 1)); }
lc() { tr '[:upper:]' '[:lower:]'; }
first() { awk 'NR==1{print $1}'; }   # strip cast's " [5e8]" annotations

c() { cast call --rpc-url "$RPC" "$@" 2>/dev/null; }

echo "== PolyStrip Polygon Mainnet preflight =="

# 1. Chain id
CHAIN_ID="$(cast chain-id --rpc-url "$RPC" 2>/dev/null || echo "?")"
[ "$CHAIN_ID" = "137" ] && pass "chain-id == 137" || fail "chain-id == $CHAIN_ID (expected 137)"

NOW="$(cast block latest -f timestamp --rpc-url "$RPC" 2>/dev/null || date +%s)"
BLOCK="$(cast block-number --rpc-url "$RPC" 2>/dev/null || echo "?")"
echo "      block $BLOCK, timestamp $NOW ($(date -u -r "$NOW" '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || date -u -d "@$NOW" '+%Y-%m-%dT%H:%M:%SZ'))"

# 2. UMA OOv3 minimum bond for USDC.e (UmaOov3Arbitrator is deployed with a 500e6 bond)
MINBOND="$(c "$OOV3" "getMinimumBond(address)(uint256)" "$USDCE" | first)"
# OOv3 requires bond >= getMinimumBond(currency); a lower (governance-set) minimum is fine.
if [[ "$MINBOND" =~ ^[0-9]+$ ]] && [ "$MINBOND" -le 500000000 ]; then
  pass "OOv3.getMinimumBond(USDC.e) == $MINBOND <= 500e6"
else
  fail "OOv3.getMinimumBond(USDC.e) == ${MINBOND:-<call failed>} (UmaOov3Arbitrator bond 500e6 must be >= this)"
fi

# 3. ASSERT_TRUTH2 whitelisted
AT2="$(c "$WHITELIST" "isIdentifierSupported(bytes32)(bool)" "$(cast format-bytes32-string ASSERT_TRUTH2)")"
[ "$AT2" = "true" ] && pass "IdentifierWhitelist ASSERT_TRUTH2 supported" || fail "ASSERT_TRUTH2 supported == ${AT2:-<call failed>}"

# 4. Adapter wiring
ADAPTER_CTF="$(c "$ADAPTER" "ctf()(address)")"
[ "$(echo "$ADAPTER_CTF" | lc)" = "$(echo "$CTF" | lc)" ] && pass "UmaCtfAdapter.ctf() == CTF" \
  || fail "UmaCtfAdapter.ctf() == ${ADAPTER_CTF:-<call failed>} (expected $CTF)"

# 5. Bytecode presence
for PAIR in "Uniswap v4 PoolManager:$POOL_MANAGER" "Uniswap v4 PositionManager:$V4_POSITION_MANAGER" \
  "Permit2:$PERMIT2" "CREATE2 deployer:$CREATE2_DEPLOYER" "USDC.e:$USDCE" "CTF:$CTF"; do
  NAME="${PAIR%%:*}"; ADDR="${PAIR##*:}"
  CODE="$(cast code --rpc-url "$RPC" "$ADDR" 2>/dev/null || echo 0x)"
  [ "${#CODE}" -gt 2 ] && pass "$NAME has code ($ADDR)" || fail "$NAME has NO code ($ADDR)"
done

# 5b. PositionManager wiring (DeployMainnet mints the v4 LP through it)
PM_POOL_MANAGER="$(c "$V4_POSITION_MANAGER" "poolManager()(address)")"
[ "$(echo "$PM_POOL_MANAGER" | lc)" = "$(echo "$POOL_MANAGER" | lc)" ] && pass "v4 PositionManager.poolManager() == PoolManager" \
  || fail "v4 PositionManager.poolManager() == ${PM_POOL_MANAGER:-<call failed>} (expected $POOL_MANAGER)"

# 6. Live market fixtures
if [ ! -f "$FIXTURE" ]; then
  fail "fixture missing: $FIXTURE"
else
  CREATOR_JSON="$(jq -r '.creator' "$FIXTURE")"
  # Markets used by the clean / finalist / trap pairs are demo-critical: resolution there is a hard FAIL.
  CRITICAL_IDS="$(jq -r '[.cleanPair.legA,.cleanPair.legB,.finalistPair.legA,.finalistPair.legB,.trapPair.legA,.trapPair.legB] | join(" ")' "$FIXTURE")"
  CREATOR_MISMATCH=0
  while IFS=$'\t' read -r ID CID QID END; do
    CRIT=0
    case " $CRITICAL_IDS " in *" $ID "*) CRIT=1 ;; esac

    GOT_CID="$(c "$CTF" "getConditionId(address,bytes32,uint256)(bytes32)" "$ADAPTER" "$QID" 2)"
    [ "$(echo "$GOT_CID" | lc)" = "$(echo "$CID" | lc)" ] && pass "$ID getConditionId(adapter,qid,2) == conditionId" \
      || fail "$ID getConditionId == ${GOT_CID:-<call failed>} (fixture $CID)"

    SLOTS="$(c "$CTF" "getOutcomeSlotCount(bytes32)(uint256)" "$CID" | first)"
    [ "$SLOTS" = "2" ] && pass "$ID outcomeSlotCount == 2" || fail "$ID outcomeSlotCount == ${SLOTS:-<call failed>}"

    DEN="$(c "$CTF" "payoutDenominator(bytes32)(uint256)" "$CID" | first)"
    if [ "$DEN" = "0" ]; then
      pass "$ID payoutDenominator == 0 (unresolved)"
    elif [ "$CRIT" = "1" ]; then
      fail "$ID payoutDenominator == ${DEN:-<call failed>} (RESOLVED; demo-critical leg)"
    else
      warn "$ID payoutDenominator == ${DEN:-<call failed>} (resolved; not used by clean/finalist/trap pairs)"
    fi

    if [ "$END" -gt $((NOW + 3600)) ]; then
      pass "$ID expectedEndUnix $END > now + 1h"
    else
      warn "$ID expectedEndUnix $END <= now + 1h (closes/closed soon; do not use for new edges)"
    fi

    # UmaCtfAdapter.questions(qid) tuple (index from 0):
    #   0 requestTimestamp, 1 reward, 2 proposalBond, 3 liveness, 4 emergencyResolutionTimestamp,
    #   5 resolved, 6 paused, 7 reset, 8 refund, 9 rewardToken, 10 creator, 11 ancillaryData
    Q="$(c "$ADAPTER" "questions(bytes32)(uint256,uint256,uint256,uint256,uint256,bool,bool,bool,bool,address,address,bytes)" "$QID")"
    REQ_TS="$(echo "$Q" | sed -n 1p | awk '{print $1}')"
    REWARD_TOKEN="$(echo "$Q" | sed -n 10p)"
    CREATOR="$(echo "$Q" | sed -n 11p)"
    if [ -z "$Q" ] || [ "$REQ_TS" = "0" ]; then
      fail "$ID UmaCtfAdapter.questions(qid) not initialized"
    else
      [ "$(echo "$REWARD_TOKEN" | lc)" = "$(echo "$USDCE" | lc)" ] && pass "$ID rewardToken == USDC.e" \
        || warn "$ID rewardToken == $REWARD_TOKEN"
      if [ "$(echo "$CREATOR" | lc)" = "$(echo "$CREATOR_JSON" | lc)" ]; then
        pass "$ID creator == fixture creator"
      else
        fail "$ID creator onchain $CREATOR != fixture creator $CREATOR_JSON"
        CREATOR_MISMATCH=1
      fi
    fi
  done < <(jq -r '.markets | unique_by(.id) | .[] | [.id, .conditionId, .questionId, (.expectedEndUnix|tostring)] | @tsv' "$FIXTURE")
  [ "$CREATOR_MISMATCH" = "1" ] && echo "NOTE  fixture .creator is wrong: fix packages/shared/src/fixtures/mainnet-questions.json"
fi

echo "== Summary: $FAILS FAIL, $WARNS WARN =="
[ "$FAILS" -eq 0 ] || exit 1
exit 0
