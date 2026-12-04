// TODO(abi): placeholder names until the contracts owner commits packages/shared/src/abi/.
// Every symbol here must be deleted and replaced by the committed ABI + types. Do not extend.
import { parseAbi } from 'viem';

export const implicationRegistryAbi = parseAbi([
  'function getEdgeCount() view returns (uint256)',
  'function edgeIds(uint256 index) view returns (bytes32)',
  'function getEdge(bytes32 edgeId) view returns (bytes32 conditionIdA, bytes32 conditionIdB, address proposer, uint8 state, uint64 warmupEnd, uint256 maxCapacityUsdc, bytes32 evidenceHash)',
  'event EdgeProposed(bytes32 indexed edgeId, address indexed proposer, bytes32 conditionIdA, bytes32 conditionIdB, uint256 bond)',
  'event EdgeChallenged(bytes32 indexed edgeId, address indexed challenger, bytes32 witnessHash)',
  'event EdgeRejected(bytes32 indexed edgeId, address indexed proposer, address indexed challenger, uint256 slashed)',
  'event EdgeActivated(bytes32 indexed edgeId, uint256 maxCapacityUsdc)',
  'event EdgeFrozen(bytes32 indexed edgeId)',
  'event EdgeSettled(bytes32 indexed edgeId)',
]);

export const polyStripVaultAbi = parseAbi([
  'function previewStrip(bytes32 edgeId, uint256 amount) view returns (uint256 advance, uint256 discount, uint256 fee)',
  'function strip(bytes32 edgeId, uint256 amount, uint256 minOut)',
  'function recombine(bytes32 edgeId, uint256 amount)',
  'function settleEdge(bytes32 edgeId)',
  'function claimSpread(bytes32 edgeId)',
  'event Stripped(bytes32 indexed edgeId, address indexed trader, uint256 amount, uint256 advance)',
  'event Recombined(bytes32 indexed edgeId, address indexed trader, uint256 amount)',
  'event EarlySwept(bytes32 indexed edgeId, uint256 amount)',
  'event Settled(bytes32 indexed edgeId, uint256 realized, uint256 senior, uint256 juniorShortfall)',
  'event SpreadClaimed(bytes32 indexed edgeId, address indexed trader, uint256 amount)',
]);

export const tranchedCreditVaultAbi = parseAbi([
  'function seniorAssets() view returns (uint256)',
  'function juniorAssets() view returns (uint256)',
  'function idleUsdc() view returns (uint256)',
  'function totalOutstandingPar() view returns (uint256)',
  'function utilization() view returns (uint256)',
]);

export const erc4626Abi = parseAbi(['function convertToAssets(uint256 shares) view returns (uint256)']);
export const erc20Abi = parseAbi(['function balanceOf(address) view returns (uint256)', 'function nonces(address) view returns (uint256)']);

export const mockLendingVaultAbi = parseAbi([
  'function ltvBps() view returns (uint256)',
  'function isLiquidated() view returns (bool)',
  'function collateralValue() view returns (uint256)',
]);

export const unwindIntentTypes = {
  UnwindIntent: [
    { name: 'trader', type: 'address' },
    { name: 'edgeId', type: 'bytes32' },
    { name: 'spreadAmount', type: 'uint256' },
    { name: 'minUsdcOut', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
  ],
} as const;

export const permitTypes = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

export const EDGE_STATES = ['PROPOSED', 'CHALLENGED', 'ACTIVE', 'REJECTED', 'FROZEN', 'SETTLED'] as const;
