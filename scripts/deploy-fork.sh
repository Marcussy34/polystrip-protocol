#!/usr/bin/env bash
set -euo pipefail

# 1. Clears any live Polygon EIP-7702 delegation code on all 7 Anvil default accounts (so ERC-1155
#    transfers / CTF splitPosition never revert on sweeper-bot delegation code).
# 2. Funds the deployer with 500 USDC.e via anvil_setStorageAt on USDC.e's balanceOf slot (slot 0),
#    avoiding pulling collateral out of Polymarket's CTF contract.
# 3. Broadcasts DeployFork.s.sol to deploy all contracts, seed $35 Senior + $15 Junior, fund
#    agent/trader accounts, and write packages/shared/src/deployments.json.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  source "$ROOT_DIR/.env"
  set +a
fi

FORK_RPC="${FORK_RPC_URL:-http://127.0.0.1:8545}"
USDC_E="0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174"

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

mkdir -p "$ROOT_DIR/packages/shared/src"

echo "Clearing Polygon EIP-7702 delegation code on all 7 Anvil demo accounts..."
for ADDR in "$DEPLOYER_ADDR" "$QUOTE_ADDR" "$RULING_ADDR" "$DISCOVERY_ADDR" "$HUNTER_ADDR" "$SOLVER_ADDR" "$TRADER_ADDR"; do
  cast rpc --rpc-url "$FORK_RPC" anvil_setCode "$ADDR" "0x" >/dev/null
done

echo "Funding deployer ($DEPLOYER_ADDR) with 500 USDC.e via anvil_setStorageAt (slot 0)..."
BAL_SLOT="$(cast index address "$DEPLOYER_ADDR" 0)"
AMOUNT_HEX="$(cast to-uint256 500000000)"
cast rpc --rpc-url "$FORK_RPC" anvil_setStorageAt "$USDC_E" "$BAL_SLOT" "$AMOUNT_HEX" >/dev/null

# Verify balance took effect
DEPLOYER_BAL="$(cast call --rpc-url "$FORK_RPC" "$USDC_E" "balanceOf(address)(uint256)" "$DEPLOYER_ADDR")"
echo "Deployer USDC.e balance: $DEPLOYER_BAL"

echo "Running DeployFork.s.sol..."
cd "$ROOT_DIR/contracts"
forge script script/DeployFork.s.sol:DeployFork --rpc-url "$FORK_RPC" --broadcast

SNAP_ID="$(cast rpc --rpc-url "$FORK_RPC" evm_snapshot | tr -d '"[:space:]')"
echo "$SNAP_ID" > "$ROOT_DIR/.fork-snapshot-id"

echo "Done! Deployment manifest saved to packages/shared/src/deployments.json."
echo "Saved post-deploy evm_snapshot ($SNAP_ID) to .fork-snapshot-id for instant UI Reset demo."
echo "Note: cleared EIP-7702 code and deployed contracts persist in anvil-state.json once you stop fork-start.sh with Ctrl-C."
