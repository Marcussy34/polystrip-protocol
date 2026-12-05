import deployments from '@deployments';
import type { PolyStripDeployments } from '@polystrip/shared';
import { IS_MAINNET } from '@/lib/chain';
import { CopyHex } from '@/components/hud';

const D = deployments as unknown as PolyStripDeployments;

const ROWS: [string, keyof PolyStripDeployments][] = [
  ['ImplicationRegistry', 'implicationRegistry'],
  ['PolyStripVault', 'polyStripVault'],
  ['TranchedCreditVault', 'tranchedCreditVault'],
  ['sPolyUSDC', 'sPolyUSDC'],
  ['jPolyUSDC', 'jPolyUSDC'],
  ['IntentUnwindRouter', 'intentUnwindRouter'],
  ['FastChallengeArbitrator', 'fastChallengeArbitrator'],
  ['UmaOov3Arbitrator', 'umaOov3Arbitrator'],
  ['LegacyCtfAdapter', 'legacyCtfAdapter'],
  ['UtilizationFeeHook', 'utilizationFeeHook'],
  ['v4 swap router', 'v4SwapRouter'],
  ['Polymarket CTF', 'ctf'],
  ['UmaCtfAdapter', 'umaCtfAdapter'],
  ['Uniswap v4 PoolManager', 'uniswapV4PoolManager'],
  ['USDC.e', 'usdcE'],
];

/** Mainnet only: every deployed / integrated contract with its PolygonScan link. */
export function ContractsFooter() {
  if (!IS_MAINNET) return null;
  const rows = ROWS.filter(([, k]) => typeof D[k] === 'string');
  return (
    <footer className="border-t border-ink bg-panel">
      <div className="mx-auto max-w-[1320px] px-8 py-5">
        <div className="num mb-2 text-[14px] text-dim">Contracts · Polygon Mainnet (137){D.deployBlock ? ` · deployed at block ${D.deployBlock.toLocaleString('en-US')}` : ''}</div>
        <ul className="grid grid-cols-1 gap-x-8 gap-y-1 text-[14px] sm:grid-cols-2 lg:grid-cols-3">
          {rows.map(([label, k]) => (
            <li key={k} className="flex items-center justify-between gap-3 border-b border-dashed border-edge py-1">
              <span className="text-dim">{label}</span>
              <CopyHex value={D[k] as string} link="address" />
            </li>
          ))}
        </ul>
      </div>
    </footer>
  );
}
