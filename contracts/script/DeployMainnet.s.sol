// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {LegacyCtfAdapter} from "../src/adapters/LegacyCtfAdapter.sol";
import {FastChallengeArbitrator} from "../src/arbitrators/FastChallengeArbitrator.sol";
import {UmaOov3Arbitrator} from "../src/arbitrators/UmaOov3Arbitrator.sol";
import {ImplicationRegistry} from "../src/ImplicationRegistry.sol";
import {TranchedCreditVault} from "../src/TranchedCreditVault.sol";
import {PolyStripVault} from "../src/PolyStripVault.sol";
import {IntentUnwindRouter} from "../src/IntentUnwindRouter.sol";
import {UtilizationFeeHook} from "../src/hooks/UtilizationFeeHook.sol";

/// @dev Minimal Uniswap Permit2 (AllowanceTransfer) surface used to fund the v4 PositionManager.
interface IPermit2Approve {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

/// @dev Minimal Uniswap v4 PositionManager surface.
interface IV4PositionManager {
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
    function nextTokenId() external view returns (uint256);
    function poolManager() external view returns (address);
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @title DeployMainnet
/// @notice Live Polygon Mainnet (chain 137) deployment of the PolyStrip core + Uniswap v4 UtilizationFeeHook
///         sPolyUSDC / USDC.e exit pool, with the same sandbox parameters as DeployFork ($50 deposit cap,
///         $5 FastChallenge bond, 300s warmup, 9d maxHorizon). MockLendingVault is omitted (fork-only Beat 3).
///
/// Keys (all REQUIRED, no defaults, Anvil well-known keys #0..#9 are rejected):
///   DEPLOYER_KEY, QUOTE_SIGNER_KEY, RULING_SIGNER_KEY, DISCOVERY_AGENT_KEY, HUNTER_AGENT_KEY,
///   SOLVER_AGENT_KEY, TRADER_KEY
/// Keys MAY repeat (the contracts never require distinct roles; e.g. proposer == challenger is legal),
/// but repeats are logged as warnings because they weaken the live demo narrative.
///
/// Budget knobs (6-decimal USDC.e units, all optional; defaults need ~$55 USDC.e on the deployer):
///   SEED_SENIOR_USDC      default 12e6   ($12 sPolyUSDC deposit, also funds the v4 pool's sPolyUSDC side)
///   SEED_JUNIOR_USDC      default  5e6   ($5 jPolyUSDC -> max edge cap = 2x Junior = $10)
///   POOL_SEED_USDC        default  2e6   (<= ~$2 USDC.e + ~2 sPolyUSDC of v4 liquidity, +/-600 ticks), minted
///                                         through the official v4 PositionManager: the deployer owns the LP NFT
///   FUND_DISCOVERY_USDC   default 11e6   (two $5 proposal bonds: Beat 1 trap + Beat 2 clean edge)
///   FUND_HUNTER_USDC      default  6e6   (one $5 challenge bond)
///   FUND_SOLVER_USDC      default  8e6   (fillUnwind liquidity: unwind needs par + trader payout; ~2-share unwinds)
///   FUND_TRADER_USDC      default 11e6   (splitPosition $5 on each leg -> 5-share strip; minStrip is $5)
///   FUND_AGENT_POL_WEI    default 0      (optional native POL top-up sent to each non-deployer wallet)
///   DEPLOYMENTS_OUT       default ../packages/shared/src/deployments.mainnet.json (dry runs MUST override)
/// Balance policy: when broadcasting (`--broadcast`), every budget item is a hard `require` and the full USDC.e
/// budget is checked up front, so an underfunded deployer fails in simulation before any tx is sent.
/// In a pure simulation (no --broadcast) shortfalls are logged as WARNINGs and the step is skipped.
/// The manifest is written when broadcasting, or in simulation only if DEPLOYMENTS_OUT is set.
contract DeployMainnet is Script {
    address internal constant USDC_E = 0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174;
    address internal constant CTF = 0x4D97DCd97eC945f40cF65F87097ACe5EA0476045;
    address internal constant UMA_CTF_ADAPTER = 0x65070BE91477460D8A7AeEb94ef92fe056C2f2A7;
    address internal constant OOV3 = 0x5953f2538F613E05bAED8A5AeFa8e6622467AD3D;
    address internal constant UNISWAP_V4_POOL_MANAGER = 0x67366782805870060151383F4BbFF9daB53e5cD6;
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    address internal constant V4_POSITION_MANAGER = 0x1Ec2eBf4F37E7363FDfe3551602425af0B3ceef9;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    // v4-periphery Actions
    uint8 internal constant ACTION_MINT_POSITION = 0x02;
    uint8 internal constant ACTION_SETTLE_PAIR = 0x0d;

    string internal constant DEFAULT_OUT = "../packages/shared/src/deployments.mainnet.json";

    struct Keys {
        uint256 deployer;
        uint256 quoteSigner;
        uint256 rulingSigner;
        uint256 discovery;
        uint256 hunter;
        uint256 solver;
        uint256 trader;
    }

    struct Deployed {
        LegacyCtfAdapter adapter;
        FastChallengeArbitrator fastArb;
        UmaOov3Arbitrator umaArb;
        TranchedCreditVault creditVault;
        ImplicationRegistry registry;
        PolyStripVault vault;
        IntentUnwindRouter unwindRouter;
        UtilizationFeeHook hook;
        PoolSwapTest v4SwapRouter;
        uint256 lpTokenId;
        uint256 deployBlock;
    }

    function run() external {
        require(block.chainid == 137, "DeployMainnet: chainid != 137 (Polygon Mainnet only)");
        require(CREATE2_DEPLOYER.code.length > 0, "DeployMainnet: CREATE2 deployer missing");
        require(UNISWAP_V4_POOL_MANAGER.code.length > 0, "DeployMainnet: v4 PoolManager missing");
        require(CTF.code.length > 0 && UMA_CTF_ADAPTER.code.length > 0, "DeployMainnet: Polymarket CTF missing");
        require(PERMIT2.code.length > 0, "DeployMainnet: Permit2 missing");
        require(
            IV4PositionManager(V4_POSITION_MANAGER).poolManager() == UNISWAP_V4_POOL_MANAGER,
            "DeployMainnet: PositionManager.poolManager() mismatch"
        );

        Keys memory k = _loadKeys();
        Deployed memory d;
        d.deployBlock = block.number;

        address deployer = vm.addr(k.deployer);
        console2.log("Deployer:", deployer);
        console2.log("Deployer POL (wei):", deployer.balance);
        console2.log("Deployer USDC.e:", IERC20(USDC_E).balanceOf(deployer));
        console2.log(_strict() ? "Mode: BROADCAST (shortfalls revert)" : "Mode: simulation (shortfalls warn)");
        _checkBudget(deployer);

        vm.startBroadcast(k.deployer);
        _deployCore(d, k);
        _deployHookAndPool(d, deployer);
        _fundAgents(k, deployer);
        vm.stopBroadcast();

        _writeManifest(d, k);
    }

    // ---------------------------------------------------------------------------------------------
    // Keys
    // ---------------------------------------------------------------------------------------------

    function _loadKeys() internal view returns (Keys memory k) {
        k.deployer = _requireSafeKey("DEPLOYER_KEY");
        k.quoteSigner = _requireSafeKey("QUOTE_SIGNER_KEY");
        k.rulingSigner = _requireSafeKey("RULING_SIGNER_KEY");
        k.discovery = _requireSafeKey("DISCOVERY_AGENT_KEY");
        k.hunter = _requireSafeKey("HUNTER_AGENT_KEY");
        k.solver = _requireSafeKey("SOLVER_AGENT_KEY");
        k.trader = _requireSafeKey("TRADER_KEY");

        uint256[7] memory all = [k.deployer, k.quoteSigner, k.rulingSigner, k.discovery, k.hunter, k.solver, k.trader];
        for (uint256 i = 0; i < 7; i++) {
            for (uint256 j = i + 1; j < 7; j++) {
                if (all[i] == all[j]) {
                    console2.log("WARNING: key reuse between role indexes", i, j);
                }
            }
        }
    }

    function _requireSafeKey(string memory name) internal view returns (uint256 pk) {
        pk = vm.envUint(name); // reverts if unset: no defaults on Mainnet
        require(pk != 0, string.concat("DeployMainnet: zero key ", name));
        require(!_isAnvilKey(pk), string.concat("DeployMainnet: Anvil default key rejected for ", name));
        require(!_isAnvilAddress(vm.addr(pk)), string.concat("DeployMainnet: Anvil default address for ", name));
    }

    /// @dev Anvil / Hardhat well-known keys for "test test ... junk" accounts #0..#9
    ///      (#0..#6 are also the DeployFork.s.sol defaults).
    function _isAnvilKey(uint256 pk) internal pure returns (bool) {
        return pk == 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
            || pk == 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d
            || pk == 0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a
            || pk == 0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6
            || pk == 0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a
            || pk == 0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba
            || pk == 0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e
            || pk == 0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356
            || pk == 0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97
            || pk == 0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6;
    }

    function _isAnvilAddress(address a) internal pure returns (bool) {
        return a == 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 || a == 0x70997970C51812dc3A010C7d01b50e0d17dc79C8
            || a == 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC || a == 0x90F79bf6EB2c4f870365E785982E1f101E93b906
            || a == 0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65 || a == 0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc
            || a == 0x976EA74026E726554dB657fA54763abd0C3a0aa9 || a == 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955
            || a == 0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f || a == 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720;
    }

    // ---------------------------------------------------------------------------------------------
    // Core
    // ---------------------------------------------------------------------------------------------

    function _deployCore(Deployed memory d, Keys memory k) internal {
        d.adapter = new LegacyCtfAdapter(CTF, USDC_E);
        d.fastArb = new FastChallengeArbitrator(5e6, vm.addr(k.rulingSigner));
        d.umaArb = new UmaOov3Arbitrator(OOV3, USDC_E, 500e6);

        // Same sandbox parameters as DeployFork (PRD 3.6): $50 cap, 10% min Junior, 85% max util,
        // 300s warmup, 9d maxHorizon, single-edge cap <= 2x Junior.
        d.creditVault = new TranchedCreditVault(USDC_E, 50e6, 1_000, 8_500);
        d.registry = new ImplicationRegistry(
            USDC_E,
            address(d.adapter),
            address(d.fastArb),
            address(d.creditVault),
            vm.addr(k.quoteSigner),
            300,
            9 days,
            20_000
        );
        d.vault = new PolyStripVault(
            USDC_E, CTF, address(d.adapter), address(d.registry), address(d.creditVault), 1e17, 25, 5e6
        );
        d.unwindRouter = new IntentUnwindRouter(USDC_E, address(d.vault));

        d.adapter.setVault(address(d.vault));
        d.fastArb.setRegistry(address(d.registry));
        d.registry.setVault(address(d.vault));
        d.creditVault.setPolyStripVault(address(d.vault));
    }

    // ---------------------------------------------------------------------------------------------
    // Uniswap v4 hook + pool
    // ---------------------------------------------------------------------------------------------

    function _deployHookAndPool(Deployed memory d, address deployer) internal {
        bytes memory hookArgs = abi.encode(UNISWAP_V4_POOL_MANAGER, address(d.creditVault));
        (address expectedHook, bytes32 salt) = HookMiner.find(
            CREATE2_DEPLOYER, uint160(Hooks.BEFORE_SWAP_FLAG), type(UtilizationFeeHook).creationCode, hookArgs
        );
        d.hook = new UtilizationFeeHook{salt: salt}(UNISWAP_V4_POOL_MANAGER, address(d.creditVault));
        require(address(d.hook) == expectedHook, "DeployMainnet: hook address mismatch");

        // PoolSwapTest settles from msg.sender only and holds no funds: safe as the demo swap router.
        // (Liquidity is NOT added via PoolModifyLiquidityTest: its positions are owned by the router, so anyone
        // could call it with a negative delta and withdraw our LP.)
        d.v4SwapRouter = new PoolSwapTest(IPoolManager(UNISWAP_V4_POOL_MANAGER));

        // Seed Senior / Junior (skip gracefully on insufficient balance)
        uint256 seedSenior = _seedSenior();
        uint256 seedJunior = _seedJunior();
        require(seedSenior + seedJunior <= 50e6, "DeployMainnet: seed exceeds $50 deposit cap");
        address sPoly = address(d.creditVault.sPolyUSDC());
        if (IERC20(USDC_E).balanceOf(deployer) >= seedSenior + seedJunior) {
            if (seedSenior > 0) {
                IERC20(USDC_E).approve(sPoly, seedSenior);
                d.creditVault.sPolyUSDC().deposit(seedSenior, deployer);
            }
            if (seedJunior > 0) {
                IERC20(USDC_E).approve(address(d.creditVault.jPolyUSDC()), seedJunior);
                d.creditVault.jPolyUSDC().deposit(seedJunior, deployer);
            }
            console2.log("Seeded Senior / Junior USDC.e:", seedSenior, seedJunior);
        } else {
            _shortfall("insufficient USDC.e to seed tranches. Needed:", seedSenior + seedJunior);
        }

        // Initialize sPolyUSDC (12-dec) / USDC.e (6-dec) dynamic-fee pool at 1:1 par
        PoolKey memory poolKey;
        uint160 sqrtPriceX96;
        bool sPolyIs0 = sPoly < USDC_E;
        if (sPolyIs0) {
            poolKey = PoolKey({
                currency0: Currency.wrap(sPoly),
                currency1: Currency.wrap(USDC_E),
                fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
                tickSpacing: 60,
                hooks: IHooks(address(d.hook))
            });
            sqrtPriceX96 = uint160((uint256(1) << 96) / 1000);
        } else {
            poolKey = PoolKey({
                currency0: Currency.wrap(USDC_E),
                currency1: Currency.wrap(sPoly),
                fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
                tickSpacing: 60,
                hooks: IHooks(address(d.hook))
            });
            sqrtPriceX96 = uint160((uint256(1) << 96) * 1000);
        }
        int24 initTick = IPoolManager(UNISWAP_V4_POOL_MANAGER).initialize(poolKey, sqrtPriceX96);
        int24 centerTick = (initTick / 60) * 60;

        // Seed pool liquidity via the official v4 PositionManager (deployer owns the LP NFT)
        uint256 poolUsdc = _poolSeed();
        uint256 poolSPoly = poolUsdc * 1e6; // 12-dec shares at ~1:1 par (first-deposit rate)
        if (poolUsdc == 0) {
            console2.log("POOL_SEED_USDC=0: pool initialized without liquidity");
        } else if (
            IERC20(USDC_E).balanceOf(deployer) >= poolUsdc && IERC20(sPoly).balanceOf(deployer) >= poolSPoly
        ) {
            d.lpTokenId = _mintPosition(poolKey, sqrtPriceX96, centerTick, sPolyIs0, sPoly, poolUsdc, poolSPoly, deployer);
        } else {
            _shortfall("insufficient USDC.e / sPolyUSDC for v4 pool seed. USDC needed:", poolUsdc);
        }
    }

    function _mintPosition(
        PoolKey memory poolKey,
        uint160 sqrtPriceX96,
        int24 centerTick,
        bool sPolyIs0,
        address sPoly,
        uint256 poolUsdc,
        uint256 poolSPoly,
        address deployer
    ) internal returns (uint256 tokenId) {
        int24 tickLower = centerTick - 600;
        int24 tickUpper = centerTick + 600;
        uint256 amount0Max = sPolyIs0 ? poolSPoly : poolUsdc;
        uint256 amount1Max = sPolyIs0 ? poolUsdc : poolSPoly;
        uint128 liquidity = LiquidityAmounts.getLiquidityForAmounts(
            sqrtPriceX96,
            TickMath.getSqrtPriceAtTick(tickLower),
            TickMath.getSqrtPriceAtTick(tickUpper),
            amount0Max,
            amount1Max
        );

        // Bounded ERC20 -> Permit2 -> PositionManager allowances (expire in 1h; never max approvals on Mainnet)
        uint48 expiry = uint48(block.timestamp + 1 hours);
        IERC20(USDC_E).approve(PERMIT2, poolUsdc);
        IERC20(sPoly).approve(PERMIT2, poolSPoly);
        IPermit2Approve(PERMIT2).approve(USDC_E, V4_POSITION_MANAGER, uint160(poolUsdc), expiry);
        IPermit2Approve(PERMIT2).approve(sPoly, V4_POSITION_MANAGER, uint160(poolSPoly), expiry);

        bytes memory actions = abi.encodePacked(ACTION_MINT_POSITION, ACTION_SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            poolKey, tickLower, tickUpper, uint256(liquidity), uint128(amount0Max), uint128(amount1Max), deployer, bytes("")
        );
        params[1] = abi.encode(poolKey.currency0, poolKey.currency1);

        tokenId = IV4PositionManager(V4_POSITION_MANAGER).nextTokenId();
        IV4PositionManager(V4_POSITION_MANAGER).modifyLiquidities(abi.encode(actions, params), block.timestamp + 1 hours);

        // Clear leftover ERC20 -> Permit2 allowances
        IERC20(USDC_E).approve(PERMIT2, 0);
        IERC20(sPoly).approve(PERMIT2, 0);
        console2.log("Minted v4 LP NFT tokenId / liquidity:", tokenId, uint256(liquidity));
    }

    // ---------------------------------------------------------------------------------------------
    // Budget
    // ---------------------------------------------------------------------------------------------

    /// @dev True when forge is broadcasting (incl. the pre-broadcast simulation of a `--broadcast` run).
    function _strict() internal view returns (bool) {
        return vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
    }

    function _shortfall(string memory what, uint256 needed) internal view {
        if (_strict()) {
            revert(string.concat("DeployMainnet: ", what, " ", vm.toString(needed)));
        }
        console2.log(string.concat("WARNING (simulation, skipped): ", what), needed);
    }

    function _seedSenior() internal view returns (uint256) {
        return vm.envOr("SEED_SENIOR_USDC", uint256(12e6));
    }

    function _seedJunior() internal view returns (uint256) {
        return vm.envOr("SEED_JUNIOR_USDC", uint256(5e6));
    }

    function _poolSeed() internal view returns (uint256) {
        return vm.envOr("POOL_SEED_USDC", uint256(2e6));
    }

    function _fundAmounts() internal view returns (uint256[4] memory a) {
        a[0] = vm.envOr("FUND_DISCOVERY_USDC", uint256(11e6));
        a[1] = vm.envOr("FUND_HUNTER_USDC", uint256(6e6));
        a[2] = vm.envOr("FUND_SOLVER_USDC", uint256(8e6));
        a[3] = vm.envOr("FUND_TRADER_USDC", uint256(11e6));
    }

    /// @dev Up-front total USDC.e budget check (pool USDC side is an upper bound: the v4 mint may use less).
    function _checkBudget(address deployer) internal view {
        uint256[4] memory f = _fundAmounts();
        uint256 total = _seedSenior() + _seedJunior() + _poolSeed() + f[0] + f[1] + f[2] + f[3];
        console2.log("Total USDC.e budget required:", total);
        if (IERC20(USDC_E).balanceOf(deployer) < total) {
            _shortfall("deployer USDC.e below total budget. Needed:", total);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Agent funding
    // ---------------------------------------------------------------------------------------------

    function _fundAgents(Keys memory k, address deployer) internal {
        uint256[4] memory f = _fundAmounts();
        _fund(deployer, vm.addr(k.discovery), f[0], "discovery");
        _fund(deployer, vm.addr(k.hunter), f[1], "hunter");
        _fund(deployer, vm.addr(k.solver), f[2], "solver");
        _fund(deployer, vm.addr(k.trader), f[3], "trader");

        uint256 polEach = vm.envOr("FUND_AGENT_POL_WEI", uint256(0));
        if (polEach > 0) {
            address[6] memory recips = [
                vm.addr(k.quoteSigner),
                vm.addr(k.rulingSigner),
                vm.addr(k.discovery),
                vm.addr(k.hunter),
                vm.addr(k.solver),
                vm.addr(k.trader)
            ];
            for (uint256 i = 0; i < 6; i++) {
                if (recips[i] == deployer) continue;
                if (deployer.balance < polEach + 0.5 ether) {
                    _shortfall("deployer POL too low for agent top-up (wei each):", polEach);
                    break;
                }
                (bool ok,) = payable(recips[i]).call{value: polEach}("");
                require(ok, "DeployMainnet: POL top-up failed");
            }
        }
    }

    function _fund(address deployer, address to, uint256 amount, string memory label) internal {
        if (amount == 0 || to == deployer) return;
        if (IERC20(USDC_E).balanceOf(deployer) < amount) {
            _shortfall(string.concat("insufficient USDC.e to fund ", label, ". Needed:"), amount);
            return;
        }
        require(IERC20(USDC_E).transfer(to, amount), "DeployMainnet: USDC.e transfer failed");
        console2.log(string.concat("Funded ", label, " USDC.e:"), amount);
    }

    // ---------------------------------------------------------------------------------------------
    // Manifest
    // ---------------------------------------------------------------------------------------------

    function _writeManifest(Deployed memory d, Keys memory k) internal {
        string memory root = "deployMainnet";
        vm.serializeUint(root, "chainId", block.chainid);
        vm.serializeUint(root, "deployBlock", d.deployBlock);
        vm.serializeAddress(root, "usdcE", USDC_E);
        vm.serializeAddress(root, "ctf", CTF);
        vm.serializeAddress(root, "umaCtfAdapter", UMA_CTF_ADAPTER);
        vm.serializeAddress(root, "oov3", OOV3);
        vm.serializeAddress(root, "uniswapV4PoolManager", UNISWAP_V4_POOL_MANAGER);
        vm.serializeAddress(root, "utilizationFeeHook", address(d.hook));
        vm.serializeAddress(root, "v4PositionManager", V4_POSITION_MANAGER);
        vm.serializeUint(root, "v4LpTokenId", d.lpTokenId);
        vm.serializeAddress(root, "v4SwapRouter", address(d.v4SwapRouter));
        vm.serializeAddress(root, "legacyCtfAdapter", address(d.adapter));
        vm.serializeAddress(root, "fastChallengeArbitrator", address(d.fastArb));
        vm.serializeAddress(root, "umaOov3Arbitrator", address(d.umaArb));
        vm.serializeAddress(root, "tranchedCreditVault", address(d.creditVault));
        vm.serializeAddress(root, "sPolyUSDC", address(d.creditVault.sPolyUSDC()));
        vm.serializeAddress(root, "jPolyUSDC", address(d.creditVault.jPolyUSDC()));
        vm.serializeAddress(root, "implicationRegistry", address(d.registry));
        vm.serializeAddress(root, "polyStripVault", address(d.vault));
        vm.serializeAddress(root, "intentUnwindRouter", address(d.unwindRouter));
        vm.serializeAddress(root, "deployer", vm.addr(k.deployer));
        vm.serializeAddress(root, "quoteSigner", vm.addr(k.quoteSigner));
        vm.serializeAddress(root, "rulingSigner", vm.addr(k.rulingSigner));
        vm.serializeAddress(root, "discoveryAgent", vm.addr(k.discovery));
        vm.serializeAddress(root, "hunterAgent", vm.addr(k.hunter));
        vm.serializeAddress(root, "solverAgent", vm.addr(k.solver));
        string memory json = vm.serializeAddress(root, "trader", vm.addr(k.trader));

        string memory out = vm.envOr("DEPLOYMENTS_OUT", string(""));
        if (bytes(out).length == 0) {
            if (!_strict()) {
                console2.log("Simulation only: manifest NOT written (set DEPLOYMENTS_OUT to write one)");
                console2.log(json);
                _logVerifyHints(d);
                return;
            }
            out = DEFAULT_OUT;
        }
        vm.writeJson(json, out);
        console2.log("Wrote deployment manifest:", out);
        _logVerifyHints(d);
        console2.log("UtilizationFeeHook:", address(d.hook));
        console2.log("deployBlock:", d.deployBlock);
    }

    /// @dev Contracts created internally by other contracts are not auto-verified by `forge script --verify`.
    function _logVerifyHints(Deployed memory d) internal view {
        address sPoly = address(d.creditVault.sPolyUSDC());
        address jPoly = address(d.creditVault.jPolyUSDC());
        console2.log("Manual PolygonScan verification (internally-created contracts), run from contracts/:");
        console2.log(
            string.concat(
                "forge verify-contract --chain 137 --watch ",
                vm.toString(sPoly),
                " src/TranchedCreditVault.sol:TrancheToken --constructor-args $(cast abi-encode 'c(address,string,string,address,bool)' ",
                vm.toString(USDC_E),
                " 'PolyStrip Senior USDC' sPolyUSDC ",
                vm.toString(address(d.creditVault)),
                " true)"
            )
        );
        console2.log(
            string.concat(
                "forge verify-contract --chain 137 --watch ",
                vm.toString(jPoly),
                " src/TranchedCreditVault.sol:TrancheToken --constructor-args $(cast abi-encode 'c(address,string,string,address,bool)' ",
                vm.toString(USDC_E),
                " 'PolyStrip Junior USDC' jPolyUSDC ",
                vm.toString(address(d.creditVault)),
                " false)"
            )
        );
        console2.log(
            string.concat(
                "PSpreadToken is created on the first strip() per edge: forge verify-contract --chain 137 --watch <pSpread> src/tokens/PSpreadToken.sol:PSpreadToken --constructor-args $(cast abi-encode 'c(string,string,address,bytes32)' 'PolyStrip Spread' pSpread ",
                vm.toString(address(d.vault)),
                " <edgeId>)"
            )
        );
    }
}
