#!/usr/bin/env bash
set -euo pipefail

# Live-market local demo (no real funds): starts an Anvil fork of the LATEST Polygon Mainnet block on
# Chain ID 31337, so the real, unresolved Dec 5/6/7 Polymarket V1 markets
# (packages/shared/src/fixtures/mainnet-questions.json) exist on the fork.
#
#   - Chain ID stays 31337 (NOT 137): Anvil demo keys, /api/demo routes, fork-resolve, Reset demo and
#     Beat 3 /stress all keep working, and nothing signed here can replay on real Polygon.
#   - Nothing is ever sent to real chain 137: the fork only READS remote state through the RPC.
#   - Uses its own state file ./anvil-live-state.json (gitignored), never ./anvil-state.json.
#   - The fork block is recorded in ./.live-fork-block (gitignored); deploy-live-fork.sh writes it to
#     deployments.live-fork.json as forkBlock.
#
# Anvil writes --dump-state ONLY when stopped cleanly with Ctrl-C (SIGINT).
# Start over from a newer block: rm anvil-live-state.json .live-fork-block, then re-run this script
# and ./scripts/deploy-live-fork.sh.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  source "$ROOT_DIR/.env"
  set +a
fi

RPC_URL="${POLYGON_ARCHIVE_RPC:-https://polygon.drpc.org}"
CHAIN_ID=31337
PORT="${LIVE_FORK_PORT:-8545}"
STATE_FILE="$ROOT_DIR/anvil-live-state.json"
BLOCK_FILE="$ROOT_DIR/.live-fork-block"

if [ "${FORK_CHAIN_ID:-31337}" != "31337" ]; then
  echo "Refusing: the live-market demo always runs on chain 31337 (FORK_CHAIN_ID=${FORK_CHAIN_ID})." >&2
  exit 1
fi

if [ -f "$STATE_FILE" ] && [ -f "$BLOCK_FILE" ]; then
  FORK_BLOCK="$(tr -d '[:space:]' < "$BLOCK_FILE")"
  echo "Loading live-fork state from $STATE_FILE (Chain ID $CHAIN_ID, fork block $FORK_BLOCK)..."
  echo "Note: updated state is saved to $STATE_FILE only when you exit cleanly with Ctrl-C."
  exec anvil \
    --fork-url "$RPC_URL" \
    --fork-block-number "$FORK_BLOCK" \
    --chain-id "$CHAIN_ID" \
    --load-state "$STATE_FILE" \
    --dump-state "$STATE_FILE" \
    --port "$PORT"
fi

# Fresh start: resolve the latest block once, then pin Anvil to it so the recorded block is exact.
FORK_BLOCK="$(cast block-number --rpc-url "$RPC_URL")"
REMOTE_CHAIN="$(cast chain-id --rpc-url "$RPC_URL")"
if [ "$REMOTE_CHAIN" != "137" ]; then
  echo "POLYGON_ARCHIVE_RPC reports chain $REMOTE_CHAIN, expected Polygon Mainnet (137) as the fork source." >&2
  exit 1
fi
echo "$FORK_BLOCK" > "$BLOCK_FILE"
rm -f "$ROOT_DIR/packages/shared/src/deployments.live-fork.json" "$ROOT_DIR/.live-fork-snapshot-id"

echo "Starting fresh live fork of Polygon Mainnet @ latest block $FORK_BLOCK (local Chain ID $CHAIN_ID, port $PORT)."
echo "No real funds: Anvil only reads remote state; transactions stay on this local node."
echo "Note: state will be dumped to $STATE_FILE ONLY when you stop Anvil cleanly with Ctrl-C."
exec anvil \
  --fork-url "$RPC_URL" \
  --fork-block-number "$FORK_BLOCK" \
  --chain-id "$CHAIN_ID" \
  --dump-state "$STATE_FILE" \
  --port "$PORT"
