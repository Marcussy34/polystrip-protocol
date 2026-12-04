#!/usr/bin/env bash
set -euo pipefail

# Starts a deterministic Polygon Mainnet Anvil Fork on Chain ID 31337 at pinned block 98,393,649.
# Replays from ./anvil-state.json if present so demos never stall on archive RPC calls.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  source "$ROOT_DIR/.env"
  set +a
fi

RPC_URL="${POLYGON_ARCHIVE_RPC:-https://polygon.drpc.org}"
FORK_BLOCK="${FORK_BLOCK:-98393649}"
CHAIN_ID="${FORK_CHAIN_ID:-31337}"
STATE_FILE="$ROOT_DIR/anvil-state.json"

if [ -f "$STATE_FILE" ]; then
  echo "Loading pre-warmed Anvil state from $STATE_FILE (Chain ID $CHAIN_ID)..."
  exec anvil --chain-id "$CHAIN_ID" --load-state "$STATE_FILE" --port 8545
else
  echo "Starting fresh Polygon fork at block $FORK_BLOCK (Chain ID $CHAIN_ID) from $RPC_URL..."
  exec anvil \
    --fork-url "$RPC_URL" \
    --fork-block-number "$FORK_BLOCK" \
    --chain-id "$CHAIN_ID" \
    --dump-state "$STATE_FILE" \
    --port 8545
fi
