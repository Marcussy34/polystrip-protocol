#!/usr/bin/env bash
set -euo pipefail

# Live-market local demo (no real funds). Run after ./scripts/live-fork-start.sh.
# Same steps as deploy-fork.sh, but against the fork of the LATEST Polygon block:
# 1. Refuses unless the RPC reports chain 31337 (never touches real Polygon, chain 137).
# 2. Clears any live Polygon EIP-7702 delegation code on all 7 Anvil default accounts.
# 3. Funds the deployer with 500 USDC.e via anvil_setStorageAt (USDC.e balanceOf slot 0).
# 4. Broadcasts DeployFork.s.sol, writing packages/shared/src/deployments.live-fork.json (gitignored)
#    with the actual fork block as forkBlock. packages/shared/src/deployments.json is NOT touched.
# 5. Saves a post-deploy evm_snapshot id to .live-fork-snapshot-id (gitignored) for Reset demo.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  source "$ROOT_DIR/.env"
  set +a
fi

FORK_RPC="${FORK_RPC_URL:-http://127.0.0.1:8545}"
USDC_E="0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174"
OUT_REL="packages/shared/src/deployments.live-fork.json"
SNAP_FILE="$ROOT_DIR/.live-fork-snapshot-id"

RPC_CHAIN="$(cast chain-id --rpc-url "$FORK_RPC")"
if [ "$RPC_CHAIN" != "31337" ]; then
  echo "Refusing: $FORK_RPC reports chain $RPC_CHAIN. The live-market demo only deploys to a local Anvil fork (31337)." >&2
  exit 1
fi

# The fork block Anvil was started from (anvil_nodeInfo), falling back to .live-fork-block.
FORK_BLOCK="$(cast rpc --rpc-url "$FORK_RPC" anvil_nodeInfo 2>/dev/null | jq -r '.forkConfig.forkBlockNumber // empty' 2>/dev/null || true)"
if [ -z "$FORK_BLOCK" ] && [ -f "$ROOT_DIR/.live-fork-block" ]; then
  FORK_BLOCK="$(tr -d '[:space:]' < "$ROOT_DIR/.live-fork-block")"
fi
if [ -z "$FORK_BLOCK" ]; then
  echo "Could not determine the fork block (is this Anvil started by ./scripts/live-fork-start.sh?)." >&2
  exit 1
fi
if [ "$FORK_BLOCK" -le 98393649 ]; then
  echo "Refusing: fork block $FORK_BLOCK is the pinned Dec 4 fork. Start ./scripts/live-fork-start.sh (latest block) instead." >&2
  exit 1
fi

DEPLOYER_PK="${DEPLOYER_KEY:-0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80}"
QUOTE_PK="${QUOTE_SIGNER_KEY:-0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d}"
RULING_PK="${RULING_SIGNER_KEY:-0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a}"
DISCOVERY_PK="${DISCOVERY_AGENT_KEY:-0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6}"
HUNTER_PK="${HUNTER_AGENT_KEY:-0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a}"
SOLVER_PK="${SOLVER_AGENT_KEY:-0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba}"
TRADER_PK="${TRADER_KEY:-0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e}"

DEPLOYER_ADDR="$(cast wallet address --private-key "$DEPLOYER_PK")"
QUOTE_ADDR="$(cast wallet address --private-key "$QUOTE_PK")"
RULING_ADDR="$(cast wallet address --private-key "$RULING_PK")"
DISCOVERY_ADDR="$(cast wallet address --private-key "$DISCOVERY_PK")"
HUNTER_ADDR="$(cast wallet address --private-key "$HUNTER_PK")"
SOLVER_ADDR="$(cast wallet address --private-key "$SOLVER_PK")"
TRADER_ADDR="$(cast wallet address --private-key "$TRADER_PK")"

echo "Live fork of Polygon Mainnet @ block $FORK_BLOCK (local chain 31337, no real funds)."

echo "Clearing Polygon EIP-7702 delegation code on all 7 Anvil demo accounts..."
for ADDR in "$DEPLOYER_ADDR" "$QUOTE_ADDR" "$RULING_ADDR" "$DISCOVERY_ADDR" "$HUNTER_ADDR" "$SOLVER_ADDR" "$TRADER_ADDR"; do
  cast rpc --rpc-url "$FORK_RPC" anvil_setCode "$ADDR" "0x" >/dev/null
done

echo "Funding deployer ($DEPLOYER_ADDR) with 500 USDC.e via anvil_setStorageAt (slot 0)..."
BAL_SLOT="$(cast index address "$DEPLOYER_ADDR" 0)"
AMOUNT_HEX="$(cast to-uint256 500000000)"
cast rpc --rpc-url "$FORK_RPC" anvil_setStorageAt "$USDC_E" "$BAL_SLOT" "$AMOUNT_HEX" >/dev/null
DEPLOYER_BAL="$(cast call --rpc-url "$FORK_RPC" "$USDC_E" "balanceOf(address)(uint256)" "$DEPLOYER_ADDR")"
echo "Deployer USDC.e balance: $DEPLOYER_BAL"

# Agent/trader accounts may already hold real USDC.e on Polygon; zero them so the demo starts from the
# same balances as the pinned fork (DeployFork funds 50/50/100/50).
for ADDR in "$DISCOVERY_ADDR" "$HUNTER_ADDR" "$SOLVER_ADDR" "$TRADER_ADDR"; do
  cast rpc --rpc-url "$FORK_RPC" anvil_setStorageAt "$USDC_E" "$(cast index address "$ADDR" 0)" "$(cast to-uint256 0)" >/dev/null
done

echo "Running DeployFork.s.sol -> $OUT_REL ..."
cd "$ROOT_DIR/contracts"
DEPLOYMENTS_OUT="../$OUT_REL" DEPLOY_FORK_BLOCK="$FORK_BLOCK" \
  forge script script/DeployFork.s.sol:DeployFork --rpc-url "$FORK_RPC" --broadcast

SNAP_ID="$(cast rpc --rpc-url "$FORK_RPC" evm_snapshot | tr -d '"[:space:]')"
echo "$SNAP_ID" > "$SNAP_FILE"

echo "Done! Live-fork deployment manifest saved to $OUT_REL (forkBlock $FORK_BLOCK)."
echo "Saved post-deploy evm_snapshot ($SNAP_ID) to .live-fork-snapshot-id for the UI Reset demo."
echo "Next: ./scripts/demo-live-run.sh   (agents need MARKET_SET=live; the script sets it)."
