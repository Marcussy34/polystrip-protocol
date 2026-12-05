'use client';

import { useAccount, useConnect, useDisconnect } from 'wagmi';
import { CHAIN_LABEL, IS_MAINNET } from '@/lib/chain';
import { useWriteGuard } from '@/hooks/useProtocol';
import { CopyHex } from '@/components/hud';

/**
 * Mainnet only: trader actions sign with the connected wallet. Shows Connect, the account, or an amber
 * "Switch to Polygon Mainnet (137)" button when the wallet is on another chain.
 */
export function WalletButton() {
  const { address, isConnected } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const guard = useWriteGuard();
  if (!IS_MAINNET) return null;

  const btn = 'num inline-flex h-9 items-center gap-2 rounded-md border border-ink px-3 text-[14px]';
  if (!isConnected) {
    const injected = connectors[0];
    return (
      <button type="button" disabled={!injected || isPending} onClick={() => injected && connect({ connector: injected })} className={`${btn} bg-ink text-raised hover:opacity-90 disabled:opacity-50`}>
        {isPending ? 'Connecting…' : 'Connect wallet'}
      </button>
    );
  }
  if (guard.wrongChain) {
    return (
      <button type="button" disabled={guard.switching} onClick={guard.switchToChain} className={`${btn} border-amber bg-raised text-amber hover:bg-panel`}>
        {guard.switching ? 'Switching…' : `Switch to ${CHAIN_LABEL}`}
      </button>
    );
  }
  return (
    <span className={`${btn} bg-raised text-ink`}>
      {address && <CopyHex value={address} link="address" />}
      <button type="button" onClick={() => disconnect()} className="text-[13px] text-dim underline decoration-dotted underline-offset-4 hover:text-ink">
        disconnect
      </button>
    </span>
  );
}
