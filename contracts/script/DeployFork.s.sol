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
///         seeds $35 Senior + $15 Junior vault deposits (inside the $50 sandbox cap), and logs all addresses.
contract DeployFork is Script {
    address internal constant USDC_E = 0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174;
    address internal constant CTF = 0x4D97DCd97eC945f40cF65F87097ACe5EA0476045;
    address internal constant OOV3 = 0x5953f2538F613E05bAED8A5AeFa8e6622467AD3D;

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

        address deployer = vm.addr(deployerPk);
        address quoteSigner = vm.addr(quoteSignerPk);
        address rulingSigner = vm.addr(rulingSignerPk);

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

        // Seed $35 Senior + $15 Junior if deployer holds >= $50 USDC.e
        if (IERC20(USDC_E).balanceOf(deployer) >= 50e6) {
            IERC20(USDC_E).approve(address(creditVault.sPolyUSDC()), 35e6);
            creditVault.sPolyUSDC().deposit(35e6, deployer);
            IERC20(USDC_E).approve(address(creditVault.jPolyUSDC()), 15e6);
            creditVault.jPolyUSDC().deposit(15e6, deployer);
        }

        vm.stopBroadcast();

        console2.log("=== PolyStrip Fork Deployment (Chain ID:", block.chainid, ") ===");
        console2.log("LegacyCtfAdapter:", address(adapter));
        console2.log("FastChallengeArbitrator:", address(fastArb));
        console2.log("UmaOov3Arbitrator:", address(umaArb));
        console2.log("TranchedCreditVault:", address(creditVault));
        console2.log("sPolyUSDC:", address(creditVault.sPolyUSDC()));
        console2.log("jPolyUSDC:", address(creditVault.jPolyUSDC()));
        console2.log("ImplicationRegistry:", address(registry));
        console2.log("PolyStripVault:", address(vault));
        console2.log("IntentUnwindRouter:", address(unwindRouter));
        console2.log("MockLendingVault:", address(mockLending));
        console2.log("quoteSigner:", quoteSigner);
        console2.log("rulingSigner:", rulingSigner);
    }
}
