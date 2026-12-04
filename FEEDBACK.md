# Uniswap v4 Developer Feedback (Polygon Mainnet Fork)

Built **PolyStrip's** standalone `sPolyUSDC / USDC.e` secondary exit pool with [`UtilizationFeeHook.sol`](./contracts/src/hooks/UtilizationFeeHook.sol) against Polygon Mainnet's live Uniswap v4 `PoolManager` (`0x67366782805870060151383F4BbFF9daB53e5cD6`) at pinned block `98,393,649`.

## What Worked Great
1. **Per-swap dynamic fee override (`LPFeeLibrary.OVERRIDE_FEE_FLAG`):** Returning `fee | 0x400000` directly from `beforeSwap()` eliminated the need for a separate keeper calling `updateDynamicLPFee()`. Reading `TranchedCreditVault.utilization()` in real time inside `beforeSwap()` took ~20 lines of clean Solidity and passed fork swap tests on the first compile.
2. **Direct `IHooks` implementation:** Implementing `IHooks` directly from `@uniswap/v4-core` avoided heavy inheritance chains and kept the hook compact and auditable.
3. **EIP-1153 transient storage + Cancun:** Once `evm_version = "cancun"` was set in `foundry.toml`, Polygon fork interactions with `PoolManager` were fast and deterministic.

## Concrete Developer Friction & Suggestions
1. **`HookMiner.sol` path mismatch in docs vs `v4-periphery`:** Several guides still reference `v4-periphery/src/utils/HookMiner.sol` and `BaseHook.sol`, whereas current `v4-periphery` places `HookMiner.sol` at `test/shared/HookMiner.sol` and omits `BaseHook.sol`. Exporting `HookMiner` under a stable `src/utils/` path (or publishing a lightweight `@uniswap/v4-hooks` package) would save hackathon teams significant debugging time.
2. **Mixed-decimal `sqrtPriceX96` initialization (`12` vs `6` decimals):** Because OpenZeppelin `ERC4626` with `_decimalsOffset() = 6` produces 12-decimal vault shares (`sPolyUSDC`) paired against 6-decimal `USDC.e`, and `currency0`/`currency1` ordering depends on the deployed address of `sPolyUSDC`, computing the 1:1 par `sqrtPriceX96` requires branching on `sPoly < USDC_E` (`2^96 / 1000` vs `2^96 * 1000`). A small helper in `v4-periphery` (`encodeParSqrtPriceX96(dec0, dec1)`) would prevent subtle off-by-1e6 pool initialization bugs.
3. **Zero initial LP fee footgun on dynamic-fee pools:** Dynamic-fee pools initialize with `fee = 0` unless `afterInitialize` calls `updateDynamicLPFee` or `beforeSwap` sets `OVERRIDE_FEE_FLAG`. A clearer compile-time or doc warning near `DYNAMIC_FEE_FLAG` would help new hook authors avoid accidental 0%-fee pools.
4. **Polygon fork testing with Anvil default keys:** On Polygon Mainnet, Anvil's default test accounts now carry live EIP-7702 delegation code. Calling `anvil_setCode <addr> 0x` before running `DeployFork.s.sol` is essential when testing ERC-1155 + Uniswap v4 flows together on a Polygon fork.
