import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Address } from "viem";

export interface PolyStripDeployments {
  chainId: number;
  forkBlock: number;
  usdcE: Address;
  ctf: Address;
  umaCtfAdapter: Address;
  oov3: Address;
  uniswapV4PoolManager: Address;
  legacyCtfAdapter: Address;
  fastChallengeArbitrator: Address;
  umaOov3Arbitrator: Address;
  tranchedCreditVault: Address;
  sPolyUSDC: Address;
  jPolyUSDC: Address;
  implicationRegistry: Address;
  polyStripVault: Address;
  intentUnwindRouter: Address;
  mockLendingVault: Address;
  deployer: Address;
  quoteSigner: Address;
  rulingSigner: Address;
  discoveryAgent: Address;
  hunterAgent: Address;
  solverAgent: Address;
  trader: Address;
  utilizationFeeHook?: Address;
  v4LiquidityRouter?: Address;
  v4SwapRouter?: Address;
}

export function loadDeployments(customPath?: string): PolyStripDeployments {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const target = customPath ?? path.join(dir, "deployments.json");
  if (!fs.existsSync(target)) {
    throw new Error(
      `Deployments file not found at ${target}. Run ./scripts/deploy-fork.sh first.`
    );
  }
  return JSON.parse(fs.readFileSync(target, "utf8")) as PolyStripDeployments;
}
