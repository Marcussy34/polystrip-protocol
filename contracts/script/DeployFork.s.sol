// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";
import {LegacyCtfAdapter} from "../src/adapters/LegacyCtfAdapter.sol";
import {FastChallengeArbitrator} from "../src/arbitrators/FastChallengeArbitrator.sol";
import {UmaOov3Arbitrator} from "../src/arbitrators/UmaOov3Arbitrator.sol";
import {ImplicationRegistry} from "../src/ImplicationRegistry.sol";
import {TranchedCreditVault} from "../src/TranchedCreditVault.sol";
import {PolyStripVault} from "../src/PolyStripVault.sol";
import {IntentUnwindRouter} from "../src/IntentUnwindRouter.sol";
import {MockLendingVault} from "../src/mocks/MockLendingVault.sol";
import {UtilizationFeeHook} from "../src/hooks/UtilizationFeeHook.sol";

/// @title DeployFork
/// @notice Deploys the full PolyStrip protocol + Uniswap v4 UtilizationFeeHook & sPolyUSDC/USDC.e pool
///         on the local Polygon Mainnet Anvil Fork (Chain ID 31337, block 98,393,649),
///         seeds $35 Senior + $15 Junior deposits, funds agent/trader accounts, and writes deployments.json.
contract DeployFork is Script {
    address internal constant USDC_E = 0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174;
    address internal constant CTF = 0x4D97DCd97eC945f40cF65F87097ACe5EA0476045;
    address internal constant UMA_CTF_ADAPTER = 0x65070BE91477460D8A7AeEb94ef92fe056C2f2A7;
    address internal constant OOV3 = 0x5953f2538F613E05bAED8A5AeFa8e6622467AD3D;
    address internal constant UNISWAP_V4_POOL_MANAGER = 0x67366782805870060151383F4BbFF9daB53e5cD6;
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    function run() external {
        uint256 deployerPk = vm.envOr(
            "DEPLOYER_KEY", uint256(0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80)
        );
        uint256 quoteSignerPk = vm.envOr(
            "QUOTE_SIGNER_KEY", uint256(0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d)
        );
        uint256 rulingSignerPk = vm.envOr(
            "RULING_SIGNER_KEY", uint256(0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a)
        );
        uint256 discoveryPk = vm.envOr(
            "DISCOVERY_AGENT_KEY", uint256(0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6)
        );
        uint256 hunterPk = vm.envOr(
            "HUNTER_AGENT_KEY", uint256(0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a)
        );
        uint256 solverPk = vm.envOr(
            "SOLVER_AGENT_KEY", uint256(0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba)
        );
        uint256 traderPk = vm.envOr(
            "TRADER_KEY", uint256(0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e)
        );

        address deployer = vm.addr(deployerPk);
        address quoteSigner = vm.addr(quoteSignerPk);
        address rulingSigner = vm.addr(rulingSignerPk);
        address discoveryAgent = vm.addr(discoveryPk);
        address hunterAgent = vm.addr(hunterPk);
        address solverAgent = vm.addr(solverPk);
        address trader = vm.addr(traderPk);

        vm.startBroadcast(deployerPk);

        LegacyCtfAdapter adapter = new LegacyCtfAdapter(CTF, USDC_E);
        FastChallengeArbitrator fastArb = new FastChallengeArbitrator(5e6, rulingSigner);
        UmaOov3Arbitrator umaArb = new UmaOov3Arbitrator(OOV3, USDC_E, 500e6);

        // Sandbox parameters from PRD Section 3.6: $50 deposit cap, 10% min Junior, 85% max util, 5 min warmup, 9d maxHorizon
        TranchedCreditVault creditVault = new TranchedCreditVault(USDC_E, 50e6, 1_000, 8_500);
        ImplicationRegistry registry = new ImplicationRegistry(
            USDC_E, address(adapter), address(fastArb), address(creditVault), quoteSigner, 300, 9 days, 20_000
        );
        PolyStripVault vault = new PolyStripVault(
            USDC_E, CTF, address(adapter), address(registry), address(creditVault), 1e17, 25, 5e6
        );
        IntentUnwindRouter unwindRouter = new IntentUnwindRouter(USDC_E, address(vault));
        MockLendingVault mockLending = new MockLendingVault(1_150_000);

        adapter.setVault(address(vault));
        fastArb.setRegistry(address(registry));
        registry.setVault(address(vault));
        creditVault.setPolyStripVault(address(vault));

        // Deploy Uniswap v4 UtilizationFeeHook via CREATE2 with BEFORE_SWAP_FLAG
        bytes memory hookArgs = abi.encode(UNISWAP_V4_POOL_MANAGER, address(creditVault));
        (, bytes32 salt) = HookMiner.find(
            CREATE2_DEPLOYER, uint160(Hooks.BEFORE_SWAP_FLAG), type(UtilizationFeeHook).creationCode, hookArgs
        );
        UtilizationFeeHook hook = new UtilizationFeeHook{salt: salt}(UNISWAP_V4_POOL_MANAGER, address(creditVault));

        // Deploy lightweight Uniswap v4 swap + liquidity routers for the secondary sPolyUSDC / USDC.e exit pool
        PoolModifyLiquidityTest v4LiqRouter = new PoolModifyLiquidityTest(IPoolManager(UNISWAP_V4_POOL_MANAGER));
        PoolSwapTest v4SwapRouter = new PoolSwapTest(IPoolManager(UNISWAP_V4_POOL_MANAGER));

        // Seed $35 Senior + $15 Junior ($50 total sandbox cap)
        address sPoly = address(creditVault.sPolyUSDC());
        uint256 deployerBal = IERC20(USDC_E).balanceOf(deployer);
        if (deployerBal >= 50e6) {
            IERC20(USDC_E).approve(sPoly, 35e6);
            creditVault.sPolyUSDC().deposit(35e6, deployer);
            IERC20(USDC_E).approve(address(creditVault.jPolyUSDC()), 15e6);
            creditVault.jPolyUSDC().deposit(15e6, deployer);
        }

        // Initialize standalone sPolyUSDC / USDC.e Uniswap v4 dynamic-fee pool (12-dec sPolyUSDC vs 6-dec USDC.e)
        PoolKey memory poolKey;
        uint160 sqrtPriceX96;
        if (sPoly < USDC_E) {
            poolKey = PoolKey({
                currency0: Currency.wrap(sPoly),
                currency1: Currency.wrap(USDC_E),
                fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
                tickSpacing: 60,
                hooks: IHooks(address(hook))
            });
            sqrtPriceX96 = uint160((uint256(1) << 96) / 1000);
        } else {
            poolKey = PoolKey({
                currency0: Currency.wrap(USDC_E),
                currency1: Currency.wrap(sPoly),
                fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
                tickSpacing: 60,
                hooks: IHooks(address(hook))
            });
            sqrtPriceX96 = uint160((uint256(1) << 96) * 1000);
        }
        int24 initTick = IPoolManager(UNISWAP_V4_POOL_MANAGER).initialize(poolKey, sqrtPriceX96);
        int24 centerTick = (initTick / 60) * 60;

        // Seed initial sPolyUSDC / USDC.e pool liquidity around 1:1 par
        if (IERC20(USDC_E).balanceOf(deployer) >= 20e6 && IERC20(sPoly).balanceOf(deployer) >= 10e12) {
            IERC20(USDC_E).approve(address(v4LiqRouter), type(uint256).max);
            IERC20(sPoly).approve(address(v4LiqRouter), type(uint256).max);
            v4LiqRouter.modifyLiquidity(
                poolKey,
                ModifyLiquidityParams({
                    tickLower: centerTick - 600,
                    tickUpper: centerTick + 600,
                    liquidityDelta: 3e11,
                    salt: bytes32(0)
                }),
                ""
            );
        }

        // Fund agent & trader accounts from deployer's remaining USDC.e
        uint256 remaining = IERC20(USDC_E).balanceOf(deployer);
        if (remaining >= 250e6) {
            IERC20(USDC_E).transfer(discoveryAgent, 50e6);
            IERC20(USDC_E).transfer(hunterAgent, 50e6);
            IERC20(USDC_E).transfer(solverAgent, 100e6);
            IERC20(USDC_E).transfer(trader, 50e6);
        }

        vm.stopBroadcast();

        // Write full deployment manifest for packages/shared, agents/, and apps/web
        string memory root = "deploy";
        vm.serializeUint(root, "chainId", block.chainid);
        // Live-market local demo (scripts/deploy-live-fork.sh) overrides the recorded fork block and the
        // output path; defaults keep the pinned-fork behaviour unchanged.
        vm.serializeUint(root, "forkBlock", vm.envOr("DEPLOY_FORK_BLOCK", uint256(98_393_649)));
        vm.serializeAddress(root, "usdcE", USDC_E);
        vm.serializeAddress(root, "ctf", CTF);
        vm.serializeAddress(root, "umaCtfAdapter", UMA_CTF_ADAPTER);
        vm.serializeAddress(root, "oov3", OOV3);
        vm.serializeAddress(root, "uniswapV4PoolManager", UNISWAP_V4_POOL_MANAGER);
        vm.serializeAddress(root, "utilizationFeeHook", address(hook));
        vm.serializeAddress(root, "v4LiquidityRouter", address(v4LiqRouter));
        vm.serializeAddress(root, "v4SwapRouter", address(v4SwapRouter));
        vm.serializeAddress(root, "legacyCtfAdapter", address(adapter));
        vm.serializeAddress(root, "fastChallengeArbitrator", address(fastArb));
        vm.serializeAddress(root, "umaOov3Arbitrator", address(umaArb));
        vm.serializeAddress(root, "tranchedCreditVault", address(creditVault));
        vm.serializeAddress(root, "sPolyUSDC", sPoly);
        vm.serializeAddress(root, "jPolyUSDC", address(creditVault.jPolyUSDC()));
        vm.serializeAddress(root, "implicationRegistry", address(registry));
        vm.serializeAddress(root, "polyStripVault", address(vault));
        vm.serializeAddress(root, "intentUnwindRouter", address(unwindRouter));
        vm.serializeAddress(root, "mockLendingVault", address(mockLending));
        vm.serializeAddress(root, "deployer", deployer);
        vm.serializeAddress(root, "quoteSigner", quoteSigner);
        vm.serializeAddress(root, "rulingSigner", rulingSigner);
        vm.serializeAddress(root, "discoveryAgent", discoveryAgent);
        vm.serializeAddress(root, "hunterAgent", hunterAgent);
        vm.serializeAddress(root, "solverAgent", solverAgent);
        string memory json = vm.serializeAddress(root, "trader", trader);

        string memory outPath = vm.envOr("DEPLOYMENTS_OUT", string("../packages/shared/src/deployments.json"));
        vm.writeJson(json, outPath);
        console2.log("Wrote deployments manifest:", outPath);
        console2.log("UtilizationFeeHook:", address(hook));
    }
}
