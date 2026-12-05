import { parseAbi } from "viem";

export const ERC20_ABI = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function nonces(address owner) view returns (uint256)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function name() view returns (string)",
]);

export const CTF_ABI = parseAbi([
  "function balanceOf(address owner, uint256 id) view returns (uint256)",
  "function setApprovalForAll(address operator, bool approved)",
  "function splitPosition(address collateralToken, bytes32 parentCollectionId, bytes32 conditionId, uint256[] partition, uint256 amount)",
  "function reportPayouts(bytes32 questionId, uint256[] payouts)",
  "function payoutDenominator(bytes32 conditionId) view returns (uint256)",
  "function payoutNumerators(bytes32 conditionId, uint256 index) view returns (uint256)",
  "function getOutcomeSlotCount(bytes32 conditionId) view returns (uint256)",
  "function getCollectionId(bytes32 parentCollectionId, bytes32 conditionId, uint256 indexSet) view returns (bytes32)",
  "function getPositionId(address collateralToken, bytes32 collectionId) view returns (uint256)",
]);

export const UMA_CTF_ADAPTER_ABI = parseAbi([
  "function questions(bytes32 questionID) view returns (uint256 requestTimestamp, uint256 reward, uint256 proposalBond, uint256 liveness, uint256 emergencyResolutionTimestamp, bool resolved, bool paused, bool reset, bool refund, address rewardToken, address creator, bytes ancillaryData)",
  "function getUpdates(bytes32 questionID, address owner) view returns ((uint256 timestamp, bytes update)[])",
]);

export const REGISTRY_ABI = parseAbi([
  "struct ClobQuote { bytes32 edgeId; uint256 askYesB; uint256 askNoA; uint64 observedAt; }",
  "struct Edge { bytes32 conditionIdA; bytes32 conditionIdB; address proposer; address challenger; uint64 expectedEndA; uint64 expectedEndB; uint64 disputeBuffer; uint64 tMax; uint64 warmupEnd; uint256 maxCapacityUsdc; uint256 proposalBondLocked; bytes32 evidenceHash; bytes32 witnessHash; bytes32 arbitrationId; uint8 state; bool wasChallenged; bool bondsInArbitrator; }",
  "function computeEdgeId(bytes32 conditionIdA, bytes32 conditionIdB) pure returns (bytes32)",
  "function getEdge(bytes32 edgeId) view returns (Edge)",
  "function getEdgeCount() view returns (uint256)",
  "function edgeIds(uint256 index) view returns (bytes32)",
  "function proposeEdge(bytes32 conditionIdA, bytes32 conditionIdB, uint64 expectedEndA, uint64 expectedEndB, uint64 disputeBuffer, bytes32 evidenceHash) returns (bytes32)",
  "function challengeEdge(bytes32 edgeId, bytes32 witnessHash) returns (bytes32)",
  "function freezeEdge(bytes32 edgeId, bytes32 witnessHash) returns (bytes32)",
  "function resolveChallenge(bytes32 edgeId)",
  "function activateEdge(bytes32 edgeId, uint256 maxCapacityUsdc, ClobQuote quote, bytes signature)",
  "function quoteSigner() view returns (address)",
  "function creditVault() view returns (address)",
  "function warmupPeriod() view returns (uint64)",
  "function maxHorizon() view returns (uint64)",
  "function maxEdgeCapBpsOfJunior() view returns (uint256)",
  "function MIN_ACTIVATION_QUOTE() view returns (uint256)",
  "function MAX_QUOTE_AGE() view returns (uint256)",
  "event EdgeProposed(bytes32 indexed edgeId, address indexed proposer, bytes32 conditionIdA, bytes32 conditionIdB, bytes32 evidenceHash, uint64 warmupEnd)",
  "event EdgeChallenged(bytes32 indexed edgeId, address indexed challenger, bytes32 witnessHash, bytes32 arbitrationId)",
  "event EdgeRejected(bytes32 indexed edgeId, address indexed challenger, uint256 bondPaid)",
  "event EdgeActivated(bytes32 indexed edgeId, uint256 maxCapacityUsdc, uint256 askYesB, uint256 askNoA)",
]);

export const FAST_ARBITRATOR_ABI = parseAbi([
  "function bondAmount() view returns (uint256)",
  "function submitRuling(bytes32 arbitrationId, bool challengerWon, bytes signature)",
  "function getArbitrationResult(bytes32 arbitrationId) view returns (bool settled, bool challengerWon)",
]);

export const VAULT_ABI = parseAbi([
  "function previewStrip(bytes32 edgeId, uint256 amount) view returns (uint256 advanceUsdc, uint256 discount, uint256 feeUsdc)",
  "function getSpreadToken(bytes32 edgeId) view returns (address)",
  "function strip(bytes32 edgeId, uint256 amount, uint256 minUsdcOut) returns (uint256)",
  "function recombine(bytes32 edgeId, uint256 amount, address receiver)",
  "function sweepEarlyResolution(bytes32 edgeId)",
  "function settleEdge(bytes32 edgeId)",
  "function claimSpread(bytes32 edgeId, uint256 amount) returns (uint256)",
  "function unclaimedSpreadPayouts() view returns (uint256)",
]);

export const CREDIT_VAULT_ABI = parseAbi([
  "function seniorAssets() view returns (uint256)",
  "function juniorAssets() view returns (uint256)",
  "function idleUsdc() view returns (uint256)",
  "function utilization() view returns (uint256)",
  "function totalOutstandingPar() view returns (uint256)",
  "function totalOutstandingAdvance() view returns (uint256)",
  "function proposerFeesOwed(address proposer) view returns (uint256)",
  "function claimProposerFees()",
]);

export const UNWIND_ROUTER_ABI = parseAbi([
  "struct UnwindIntent { address trader; bytes32 edgeId; uint256 spreadAmount; uint256 minUsdcOut; uint256 deadline; uint256 nonce; }",
  "struct PermitSig { uint256 deadline; uint8 v; bytes32 r; bytes32 s; }",
  "function fillUnwind(UnwindIntent intent, bytes intentSig, PermitSig permitSig, uint256 usdcToTrader)",
  "function cancelIntent(uint256 nonce)",
  "function isNonceUsed(address trader, uint256 nonce) view returns (bool)",
]);

export const UTILIZATION_FEE_HOOK_ABI = parseAbi([
  "function getDynamicFee() view returns (uint24)",
  "function computeFeeForUtilization(uint256 utilBps) pure returns (uint24)",
  "function BASE_FEE() view returns (uint24)",
  "function KINK_FEE() view returns (uint24)",
  "function MAX_HOOK_FEE() view returns (uint24)",
]);
