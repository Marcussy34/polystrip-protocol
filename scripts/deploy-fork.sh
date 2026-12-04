#!/usr/bin/env bash
set -euo pipefail

# Funds the Anvil deployer with 500 USDC.e from Polygon's CTF (which holds 175.9M USDC.e at block 98,393,649),
# then broadcasts DeployFork.s.sol to deploy all contracts, seed $35 Senior + $15 Junior, fund agent/trader
# accounts, and write packages/shared/src/deployments.json.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  source "$ROOT_DIR/.env"
  set +a
fi

FORK_RPC="${FORK_RPC_URL:-http://127.0.0.1:8545}"
USDC_E="0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174"
USDC_WHALE="0x4D97DCd97eC945f40cF65F87097ACe5EA0476045" # Polymarket CTF holds 175.9M USDC.e at block 98,393,649
DEPLOYER_PK="${DEPLOYER_KEY:-0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80}"
DEPLOYER_ADDR="$(cast wallet address --private-key "$DEPLOYER_PK")"

mkdir -p "$ROOT_DIR/packages/shared/src"

echo "Funding deployer ($DEPLOYER_ADDR) with 500 USDC.e on local Anvil fork ($FORK_RPC)..."
cast rpc --rpc-url "$FORK_RPC" anvil_setBalance "$USDC_WHALE" "0x56bc75e2d63100000" >/dev/null
cast rpc --rpc-url "$FORK_RPC" anvil_impersonateAccount "$USDC_WHALE" >/dev/null
cast send --rpc-url "$FORK_RPC" --from "$USDC_WHALE" --unlocked "$USDC_E" "transfer(address,uint256)" "$DEPLOYER_ADDR" 500000000 >/dev/null
cast rpc --rpc-url "$FORK_RPC" anvil_stopImpersonatingAccount "$USDC_WHALE" >/dev/null

echo "Running DeployFork.s.sol..."
cd "$ROOT_DIR/contracts"
forge script script/DeployFork.s.sol:DeployFork --rpc-url "$FORK_RPC" --broadcast

echo "Done! Deployment manifest saved to packages/shared/src/deployments.json."
echo "Remember: stop scripts/fork-start.sh with Ctrl-C to persist anvil-state.json."
