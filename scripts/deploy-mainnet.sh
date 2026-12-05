#!/usr/bin/env bash
# PolyStrip live Polygon Mainnet (chain 137) deployment wrapper.
#
#   ./scripts/deploy-mainnet.sh --dry-run   # simulate + broadcast ONLY to $DRY_RUN_RPC (a local anvil fork you started)
#   ./scripts/deploy-mainnet.sh             # REAL broadcast to $POLYGON_RPC_URL with PolygonScan verification
#   ./scripts/deploy-mainnet.sh --yes       # skip the typed "DEPLOY" confirmation (real mode)
#
# Reads secrets from .env.mainnet (gitignored), never from .env. See .env.mainnet.example.
#
# Dry run: this script starts NOTHING itself. Start the fork first, e.g.
#   anvil --fork-url "$POLYGON_RPC_URL" --chain-id 137 --port 8546
# then fund the wallets on that fork (anvil_setBalance / USDC.e slot-0 anvil_setStorageAt) and run
#   DRY_RUN_RPC=http://127.0.0.1:8546 ./scripts/deploy-mainnet.sh --dry-run
# The dry run writes its manifest to contracts/dry-run/deployments.mainnet.dryrun.json, never to
# packages/shared/src/deployments.mainnet.json.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${MAINNET_ENV_FILE:-$ROOT_DIR/.env.mainnet}"

DRY_RUN=0
ASSUME_YES=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --yes|-y) ASSUME_YES=1 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Unknown argument: $arg" >&2; exit 2 ;;
  esac
done

if [ ! -f "$ENV_FILE" ]; then
  echo "Missing $ENV_FILE (copy .env.mainnet.example and fill in fresh Mainnet-only keys)." >&2
  exit 1
fi
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

# ---------------------------------------------------------------------------------------------
# Key checks (bash side; DeployMainnet.s.sol repeats them onchain-side before broadcasting)
# ---------------------------------------------------------------------------------------------
ANVIL_KEYS=(
  ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
  59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d
  5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a
  7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6
  47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a
  8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba
  92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e
  4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356
  dbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97
  2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6
)
KEY_VARS=(DEPLOYER_KEY QUOTE_SIGNER_KEY RULING_SIGNER_KEY DISCOVERY_AGENT_KEY HUNTER_AGENT_KEY SOLVER_AGENT_KEY TRADER_KEY)
for VAR in "${KEY_VARS[@]}"; do
  VAL="${!VAR:-}"
  if [ -z "$VAL" ]; then
    echo "REFUSING: $VAR is not set in $ENV_FILE" >&2
    exit 1
  fi
  NORM="$(echo "${VAL#0x}" | tr '[:upper:]' '[:lower:]')"
  if ! [[ "$NORM" =~ ^[0-9a-f]{64}$ ]]; then
    echo "REFUSING: $VAR is not a 32-byte hex private key" >&2
    exit 1
  fi
  for AK in "${ANVIL_KEYS[@]}"; do
    if [ "$NORM" = "$AK" ]; then
      echo "REFUSING: $VAR is a well-known Anvil default key. Generate fresh keys (cast wallet new)." >&2
      exit 1
    fi
  done
done

# Derive an address from the private key held in env var $1 WITHOUT putting the key in argv
# (cast's --private-key flag would expose it to every local user via `ps`). The key is already exported
# by `set -a; source .env.mainnet`; node reads it from its own environment, which is only readable by
# the same user / root. Uses viem from the agents package (@polystrip/agents).
AGENTS_DIR="$ROOT_DIR/agents/polystrip-agents"
if [ ! -d "$AGENTS_DIR/node_modules/viem" ]; then
  echo "REFUSING: $AGENTS_DIR/node_modules/viem missing (run pnpm install once); needed to derive addresses" >&2
  echo "          without passing private keys on the command line." >&2
  exit 1
fi
addr_of() {
  ( cd "$AGENTS_DIR" && PS_KEY_VAR="$1" node --input-type=module -e '
      import { privateKeyToAccount } from "viem/accounts";
      const k = process.env[process.env.PS_KEY_VAR] ?? "";
      console.log(privateKeyToAccount(k.startsWith("0x") ? k : `0x${k}`).address);
    ' )
}

# ---------------------------------------------------------------------------------------------
# Target RPC
# ---------------------------------------------------------------------------------------------
if [ "$DRY_RUN" = "1" ]; then
  : "${DRY_RUN_RPC:?Set DRY_RUN_RPC to your local anvil fork (e.g. http://127.0.0.1:8546)}"
  case "$DRY_RUN_RPC" in
    http://127.0.0.1:*|http://localhost:*) ;;
    *) echo "REFUSING: DRY_RUN_RPC must be a local anvil URL (http://127.0.0.1:<port> or http://localhost:<port>)" >&2; exit 1 ;;
  esac
  TARGET_RPC="$DRY_RUN_RPC"
  mkdir -p "$ROOT_DIR/contracts/dry-run"
  export DEPLOYMENTS_OUT="./dry-run/deployments.mainnet.dryrun.json"
  echo "== DRY RUN against local fork $TARGET_RPC (no Mainnet broadcast) =="
else
  : "${POLYGON_RPC_URL:?Set POLYGON_RPC_URL in $ENV_FILE}"
  : "${ETHERSCAN_API_KEY:?Set ETHERSCAN_API_KEY in $ENV_FILE (Etherscan V2 multichain key, covers PolygonScan) for --verify}"
  TARGET_RPC="$POLYGON_RPC_URL"
  unset DEPLOYMENTS_OUT # always write the canonical packages/shared/src/deployments.mainnet.json
  echo "== LIVE Polygon Mainnet deployment =="
fi

CHAIN_ID="$(cast chain-id --rpc-url "$TARGET_RPC")"
if [ "$CHAIN_ID" != "137" ]; then
  echo "REFUSING: target RPC chain-id is $CHAIN_ID (expected 137)" >&2
  exit 1
fi

# ---------------------------------------------------------------------------------------------
# Preflight (read-only PRD B2 checks against the same RPC we are about to deploy to)
# ---------------------------------------------------------------------------------------------
echo "Running preflight..."
PREFLIGHT_RPC="$TARGET_RPC" "$ROOT_DIR/scripts/preflight-mainnet.sh"

# ---------------------------------------------------------------------------------------------
# Balances + confirmation
# ---------------------------------------------------------------------------------------------
USDC_E=0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174
DEPLOYER_ADDR="$(addr_of DEPLOYER_KEY)"
POL_BAL="$(cast balance --ether --rpc-url "$TARGET_RPC" "$DEPLOYER_ADDR")"
USDC_RAW="$(cast call --rpc-url "$TARGET_RPC" "$USDC_E" "balanceOf(address)(uint256)" "$DEPLOYER_ADDR" | awk '{print $1}')"
USDC_FMT="$(cast to-unit "$USDC_RAW" 6 2>/dev/null || echo "$USDC_RAW raw")"
echo
echo "Deployer:        $DEPLOYER_ADDR"
echo "POL balance:     $POL_BAL"
echo "USDC.e balance:  $USDC_FMT"
for VAR in QUOTE_SIGNER_KEY RULING_SIGNER_KEY DISCOVERY_AGENT_KEY HUNTER_AGENT_KEY SOLVER_AGENT_KEY TRADER_KEY; do
  printf '%-20s %s\n' "${VAR%_KEY}:" "$(addr_of "$VAR")"
done
echo "Budget: seed Senior=${SEED_SENIOR_USDC:-12000000} Junior=${SEED_JUNIOR_USDC:-5000000} pool=${POOL_SEED_USDC:-2000000}" \
  "fund discovery=${FUND_DISCOVERY_USDC:-11000000} hunter=${FUND_HUNTER_USDC:-6000000}" \
  "solver=${FUND_SOLVER_USDC:-8000000} trader=${FUND_TRADER_USDC:-11000000} (6-dec USDC.e units)"
echo

TOTAL=$(( ${SEED_SENIOR_USDC:-12000000} + ${SEED_JUNIOR_USDC:-5000000} + ${POOL_SEED_USDC:-2000000} + ${FUND_DISCOVERY_USDC:-11000000} + ${FUND_HUNTER_USDC:-6000000} + ${FUND_SOLVER_USDC:-8000000} + ${FUND_TRADER_USDC:-11000000} ))
echo "Total USDC.e required: $TOTAL (deployer has $USDC_RAW). Broadcast mode hard-fails in simulation if short."
echo "Expect ~23M gas total (~13 POL at 570 gwei); keep >= 20 POL on the deployer."
echo
echo "WARNING: send NOTHING from the deployer while this script runs. Contract addresses (and the CREATE2"
echo "         hook salt mined against the creditVault address) are fixed from the deployer nonce at simulation"
echo "         time; a nonce change before/while broadcasting yields a hook bound to the wrong vault."
echo "         Dry-run addresses will NOT match the live ones (different nonce/state); never reuse them."
echo

if [ "$DRY_RUN" = "0" ] && [ "$ASSUME_YES" = "0" ]; then
  read -r -p "This broadcasts REAL transactions on Polygon Mainnet. Type DEPLOY to continue: " CONFIRM
  if [ "$CONFIRM" != "DEPLOY" ]; then
    echo "Aborted."
    exit 1
  fi
fi

# ---------------------------------------------------------------------------------------------
# Post-broadcast verification
# ---------------------------------------------------------------------------------------------
# DeployMainnet.s.sol writes the manifest during forge's SIMULATION pass, i.e. before any broadcast tx
# has landed. A manifest therefore proves nothing on its own: check it against the chain before agents
# or the web app consume it. On failure the manifest is renamed to *.UNVERIFIED so nothing picks it up.
V4_POSITION_MANAGER=0x1Ec2eBf4F37E7363FDfe3551602425af0B3ceef9 # must match DeployMainnet.s.sol
BROADCAST_LOG="$ROOT_DIR/contracts/broadcast/DeployMainnet.s.sol/137/run-latest.json"
EOA_KEYS='["deployer","quoteSigner","rulingSigner","discoveryAgent","hunterAgent","solverAgent","trader"]'
REQUIRED_CONTRACT_KEYS="implicationRegistry tranchedCreditVault sPolyUSDC jPolyUSDC polyStripVault intentUnwindRouter utilizationFeeHook v4SwapRouter legacyCtfAdapter fastChallengeArbitrator umaOov3Arbitrator"
VERIFY_FAILS=0
MANIFEST_FRESH=0
vfail() { echo "VERIFY FAIL  $*" >&2; VERIFY_FAILS=$((VERIFY_FAILS + 1)); }
vpass() { echo "VERIFY PASS  $*"; }
lower() { tr '[:upper:]' '[:lower:]'; }

verify_deployment() {
  local manifest="$1" rpc="$2"
  VERIFY_FAILS=0
  MANIFEST_FRESH=0
  echo
  echo "== Verifying $manifest against the chain =="
  if [ ! -f "$manifest" ]; then
    vfail "manifest not found: $manifest"
    return 0
  fi
  if [ "$manifest" -nt "$RUN_STAMP" ]; then
    MANIFEST_FRESH=1
  else
    vfail "manifest was not rewritten by this run (forge likely failed before writing it); left untouched: $manifest"
  fi
  if ! jq -e . "$manifest" >/dev/null 2>&1; then
    vfail "manifest is not valid JSON"
    return 0
  fi

  local chain mdeployer
  chain="$(jq -r '.chainId' "$manifest")"
  if [ "$chain" = "137" ]; then vpass "manifest chainId == 137"; else vfail "manifest chainId == $chain (expected 137)"; fi

  mdeployer="$(jq -r '.deployer // empty' "$manifest")"
  if [ "$(echo "$mdeployer" | lower)" = "$(echo "$DEPLOYER_ADDR" | lower)" ]; then
    vpass "manifest deployer == DEPLOYER_KEY address"
  else
    vfail "manifest deployer ${mdeployer:-<missing>} != DEPLOYER_KEY address $DEPLOYER_ADDR"
  fi

  local k
  for k in $REQUIRED_CONTRACT_KEYS; do
    jq -e --arg k "$k" 'has($k)' "$manifest" >/dev/null || vfail "manifest missing key $k"
  done

  # Every non-EOA address in the manifest must have bytecode on the target chain.
  local key addr code
  while IFS=$'\t' read -r key addr; do
    code="$(cast code --rpc-url "$rpc" "$addr" 2>/dev/null || echo 0x)"
    if [ "${#code}" -gt 2 ]; then vpass "$key has code ($addr)"; else vfail "$key has NO code at $addr"; fi
  done < <(jq -r --argjson eoa "$EOA_KEYS" \
    'to_entries[]
     | select((.value | type) == "string" and (.value | test("^0x[0-9a-fA-F]{40}$")))
     | select(.key as $k | $eoa | index($k) | not)
     | [.key, .value] | @tsv' "$manifest")

  # The v4 LP NFT must exist and belong to the deployer (it is minted mid-script).
  local token owner
  token="$(jq -r '.v4LpTokenId // 0' "$manifest")"
  if [ "${POOL_SEED_USDC:-2000000}" = "0" ] && [ "$token" = "0" ]; then
    echo "VERIFY SKIP  POOL_SEED_USDC=0: no v4 LP NFT expected"
  elif [ "$token" = "0" ]; then
    vfail "v4LpTokenId is 0 (LP mint skipped or failed)"
  else
    owner="$(cast call --rpc-url "$rpc" "$V4_POSITION_MANAGER" "ownerOf(uint256)(address)" "$token" 2>/dev/null || true)"
    if [ -n "$owner" ] && [ "$(echo "$owner" | lower)" = "$(echo "$DEPLOYER_ADDR" | lower)" ]; then
      vpass "PositionManager.ownerOf($token) == deployer"
    else
      vfail "PositionManager.ownerOf($token) == ${owner:-<call failed / no such token>} (expected deployer $DEPLOYER_ADDR)"
    fi
  fi

  # Every broadcast tx must have a successful receipt (also covers txs that create no contract, e.g. funding).
  if [ -f "$BROADCAST_LOG" ] && [ "$BROADCAST_LOG" -nt "$RUN_STAMP" ]; then
    local ntx nrc nbad
    ntx="$(jq '(.transactions // []) | length' "$BROADCAST_LOG" 2>/dev/null || echo "?")"
    nrc="$(jq '(.receipts // []) | length' "$BROADCAST_LOG" 2>/dev/null || echo "?")"
    nbad="$(jq '[(.receipts // [])[] | select(.status != "0x1")] | length' "$BROADCAST_LOG" 2>/dev/null || echo "?")"
    if [ "$ntx" = "$nrc" ] && [ "$nbad" = "0" ] && [ "$ntx" != "0" ]; then
      vpass "broadcast log: $nrc/$ntx receipts, all status 0x1"
    else
      vfail "broadcast log: $nrc receipts for $ntx txs, $nbad unsuccessful ($BROADCAST_LOG)"
    fi
  else
    vfail "no broadcast log written by this run at $BROADCAST_LOG"
  fi
  return 0
}

finish_verification() {
  local manifest="$1" forge_rc="$2"
  if [ "$VERIFY_FAILS" -ne 0 ]; then
    if [ -f "$manifest" ] && [ "$MANIFEST_FRESH" = "1" ]; then
      mv -f "$manifest" "$manifest.UNVERIFIED"
      echo >&2
      echo "Manifest renamed to $manifest.UNVERIFIED ($VERIFY_FAILS check(s) failed; forge exit $forge_rc)." >&2
    fi
    echo "The deployment did NOT verify onchain. Inspect contracts/broadcast/DeployMainnet.s.sol/137/run-latest.json" >&2
    echo "for pending/failed txs, finish it with the same forge script command plus --resume, then re-check." >&2
    echo "Do NOT simply re-run this script: a fresh run deploys a second set of contracts at new nonces." >&2
    exit 1
  fi
  if [ "$forge_rc" -ne 0 ]; then
    echo "All onchain checks passed, but forge exited $forge_rc (often a PolygonScan --verify failure)." >&2
    echo "Re-run verification with --resume --verify; the manifest is kept." >&2
    exit "$forge_rc"
  fi
  echo "All onchain checks passed."
}

# ---------------------------------------------------------------------------------------------
# forge script
# ---------------------------------------------------------------------------------------------
RUN_STAMP="$(mktemp -t polystrip-deploy-stamp.XXXXXX)"
trap 'rm -f "$RUN_STAMP"' EXIT
touch -t "$(date -v-1S '+%Y%m%d%H%M.%S' 2>/dev/null || date -d '-1 second' '+%Y%m%d%H%M.%S')" "$RUN_STAMP" # files forge writes are strictly newer

cd "$ROOT_DIR/contracts"
FORGE_RC=0
if [ "$DRY_RUN" = "1" ]; then
  MANIFEST="$ROOT_DIR/contracts/dry-run/deployments.mainnet.dryrun.json"
  # --broadcast here only reaches the local anvil fork at $DRY_RUN_RPC (enforced to be localhost above)
  # --no-storage-caching: anvil_set* cheats do not bump the block number, so forge's cached fork state goes stale
  forge script script/DeployMainnet.s.sol:DeployMainnet --rpc-url "$TARGET_RPC" --broadcast --slow --no-storage-caching \
    || FORGE_RC=$?
  verify_deployment "$MANIFEST" "$TARGET_RPC"
  finish_verification "$MANIFEST" "$FORGE_RC"
  echo "Dry-run manifest: contracts/dry-run/deployments.mainnet.dryrun.json"
  echo "NOTE: the dry run also wrote contracts/broadcast/DeployMainnet.s.sol/137/ (same chain id as the live run)."
else
  MANIFEST="$ROOT_DIR/packages/shared/src/deployments.mainnet.json"
  forge script script/DeployMainnet.s.sol:DeployMainnet \
    --rpc-url "$TARGET_RPC" \
    --broadcast --slow \
    --verify --etherscan-api-key "$ETHERSCAN_API_KEY" \
    --chain 137 \
    || FORGE_RC=$?
  verify_deployment "$MANIFEST" "$TARGET_RPC"
  finish_verification "$MANIFEST" "$FORGE_RC"
  echo "Wrote packages/shared/src/deployments.mainnet.json (verified onchain)"
  echo "TrancheToken x2 (sPolyUSDC/jPolyUSDC) and PSpreadToken are created internally and need manual"
  echo "forge verify-contract: the exact commands are printed in the forge logs above (\"Manual PolygonScan verification\")."
fi
