// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {LegacyCtfAdapter} from "../src/adapters/LegacyCtfAdapter.sol";
import {FastChallengeArbitrator} from "../src/arbitrators/FastChallengeArbitrator.sol";
import {UmaOov3Arbitrator} from "../src/arbitrators/UmaOov3Arbitrator.sol";
import {ImplicationRegistry} from "../src/ImplicationRegistry.sol";
import {TranchedCreditVault} from "../src/TranchedCreditVault.sol";
import {PolyStripVault} from "../src/PolyStripVault.sol";
import {IntentUnwindRouter} from "../src/IntentUnwindRouter.sol";
import {MockLendingVault} from "../src/mocks/MockLendingVault.sol";

/// @title DeployFork
/// @notice Deploys the full PolyStrip protocol on the local Polygon Mainnet Anvil Fork (Chain ID 31337, block 98,393,649),
///         funds agent/trader accounts, seeds $35 Senior + $15 Junior deposits, and writes packages/shared/src/deployments.json.
contract DeployFork is Script {
    address internal constant USDC_E = 0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174;
    address internal constant CTF = 0x4D97DCd97eC945f40cF65F87097ACe5EA0476045;
    address internal constant UMA_CTF_ADAPTER = 0x65070BE91477460D8A7AeEb94ef92fe056C2f2A7;
    address internal constant OOV3 = 0x5953f2538F613E05bAED8A5AeFa8e6622467AD3D;
    address internal constant UNISWAP_V4_POOL_MANAGER = 0x67366782805870060151383F4BbFF9daB53e5cD6;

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

        // Seed $35 Senior + $15 Junior ($50 total sandbox cap) and fund agent/trader accounts from deployer's USDC.e
        uint256 deployerBal = IERC20(USDC_E).balanceOf(deployer);
        if (deployerBal >= 50e6) {
            IERC20(USDC_E).approve(address(creditVault.sPolyUSDC()), 35e6);
            creditVault.sPolyUSDC().deposit(35e6, deployer);
            IERC20(USDC_E).approve(address(creditVault.jPolyUSDC()), 15e6);
            creditVault.jPolyUSDC().deposit(15e6, deployer);
        }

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
        vm.serializeUint(root, "forkBlock", 98_393_649);
        vm.serializeAddress(root, "usdcE", USDC_E);
        vm.serializeAddress(root, "ctf", CTF);
        vm.serializeAddress(root, "umaCtfAdapter", UMA_CTF_ADAPTER);
        vm.serializeAddress(root, "oov3", OOV3);
        vm.serializeAddress(root, "uniswapV4PoolManager", UNISWAP_V4_POOL_MANAGER);
        vm.serializeAddress(root, "legacyCtfAdapter", address(adapter));
        vm.serializeAddress(root, "fastChallengeArbitrator", address(fastArb));
        vm.serializeAddress(root, "umaOov3Arbitrator", address(umaArb));
        vm.serializeAddress(root, "tranchedCreditVault", address(creditVault));
        vm.serializeAddress(root, "sPolyUSDC", address(creditVault.sPolyUSDC()));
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

        vm.writeJson(json, "../packages/shared/src/deployments.json");
        console2.log("Wrote packages/shared/src/deployments.json for chainId:", block.chainid);
    }
}
