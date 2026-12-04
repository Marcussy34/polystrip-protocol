// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface ICTF {
    function splitPosition(
        address collateralToken,
        bytes32 parentCollectionId,
        bytes32 conditionId,
        uint256[] calldata partition,
        uint256 amount
    ) external;

    function redeemPositions(
        address collateralToken,
        bytes32 parentCollectionId,
        bytes32 conditionId,
        uint256[] calldata indexSets
    ) external;

    function reportPayouts(bytes32 questionId, uint256[] calldata payouts) external;

    function balanceOf(address owner, uint256 id) external view returns (uint256);

    function getCollectionId(bytes32 parentCollectionId, bytes32 conditionId, uint256 indexSet)
        external
        view
        returns (bytes32);

    function getPositionId(address collateralToken, bytes32 collectionId) external view returns (uint256);

    function payoutDenominator(bytes32 conditionId) external view returns (uint256);

    function payoutNumerators(bytes32 conditionId, uint256 index) external view returns (uint256);

    function getOutcomeSlotCount(bytes32 conditionId) external view returns (uint256);
}

interface IOOV3 {
    function getMinimumBond(address currency) external view returns (uint256);
    function defaultLiveness() external view returns (uint64);
    function cachedOracle() external view returns (address);

    function assertTruth(
        bytes memory claim,
        address asserter,
        address callbackRecipient,
        address escalationManager,
        uint64 liveness,
        IERC20 currency,
        uint256 bond,
        bytes32 identifier,
        bytes32 domainId
    ) external returns (bytes32);

    function disputeAssertion(bytes32 assertionId, address disputer) external;
    function settleAssertion(bytes32 assertionId) external;
}

/// @notice Verifies the 6 Polygon Mainnet fork recipes from PRD Section 9.4 at pinned block 98,393,649.
contract ForkRecipesTest is Test {
    uint256 internal constant FORK_BLOCK = 98_393_649;

    address internal constant USDC_E = 0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174;
    address internal constant CTF = 0x4D97DCd97eC945f40cF65F87097ACe5EA0476045;
    address internal constant UMA_CTF_ADAPTER = 0x65070BE91477460D8A7AeEb94ef92fe056C2f2A7;
    address internal constant OOV3 = 0x5953f2538F613E05bAED8A5AeFa8e6622467AD3D;
    address internal constant UMA_STORE = 0xE58480CA74f1A819faFd777BEDED4E2D5629943d;

    // Dec 4 ETH ladder fixtures (PRD Appendix B1)
    bytes32 internal constant COND_B = 0x47026710169d42bf8441818f602fb7a22cb2315c0176ac244bfa67b4a29f7327; // > $1,600
    bytes32 internal constant QID_B = 0x3d36b89b7c81379bb1e98b90248eb9fe19d9e35bc74a31d8f35114acaf7920db;
    bytes32 internal constant COND_A = 0x6147c5711c6558bbf8accffacdf89710d99016580b91c3eb6c54f17f7fced265; // > $1,800
    bytes32 internal constant QID_A = 0xfd31ff0a2461917f1cc01a2617b184f895a6ffed3b7fad0f89353eef6fad80cb;
    bytes32 internal constant COND_V2 = 0x019e64dcc06c8600f791f0420cb628ef36000000000000000000000000000000;

    bytes32 internal constant ASSERT_TRUTH = bytes32("ASSERT_TRUTH");
    bytes32 internal constant ASSERT_TRUTH2 = bytes32("ASSERT_TRUTH2");

    address internal trader = makeAddr("trader");

    function setUp() public {
        string memory rpc = vm.envOr("POLYGON_ARCHIVE_RPC", string("https://polygon.drpc.org"));
        vm.createSelectFork(rpc, FORK_BLOCK);
    }

    function _partition() internal pure returns (uint256[] memory sets) {
        sets = new uint256[](2);
        sets[0] = 1;
        sets[1] = 2;
    }

    function _posId(bytes32 cond, uint256 indexSet) internal view returns (uint256) {
        bytes32 coll = ICTF(CTF).getCollectionId(bytes32(0), cond, indexSet);
        return ICTF(CTF).getPositionId(USDC_E, coll);
    }

    function test_Recipe1_DealAndSplit() public {
        assertEq(ICTF(CTF).getOutcomeSlotCount(COND_A), 2);
        assertEq(ICTF(CTF).getOutcomeSlotCount(COND_B), 2);
        assertEq(ICTF(CTF).getOutcomeSlotCount(COND_V2), 0);

        deal(USDC_E, trader, 100e6);
        vm.startPrank(trader);
        IERC20(USDC_E).approve(CTF, type(uint256).max);
        ICTF(CTF).splitPosition(USDC_E, bytes32(0), COND_A, _partition(), 10e6);
        ICTF(CTF).splitPosition(USDC_E, bytes32(0), COND_B, _partition(), 10e6);
        vm.stopPrank();

        assertEq(IERC20(USDC_E).balanceOf(trader), 80e6);
        assertEq(ICTF(CTF).balanceOf(trader, _posId(COND_B, 1)), 10e6); // YES(B)
        assertEq(ICTF(CTF).balanceOf(trader, _posId(COND_A, 2)), 10e6); // NO(A)
    }

    function test_Recipe2_AsymmetricFiftyFifty() public {
        deal(USDC_E, trader, 20e6);
        vm.startPrank(trader);
        IERC20(USDC_E).approve(CTF, type(uint256).max);
        ICTF(CTF).splitPosition(USDC_E, bytes32(0), COND_A, _partition(), 10e6);
        ICTF(CTF).splitPosition(USDC_E, bytes32(0), COND_B, _partition(), 10e6);
        // Transfer away the legs we don't hold in the pair (YES(A) and NO(B))
        vm.stopPrank();

        // Impersonate UmaCtfAdapter to force A=[1,0] (YES) and B=[1,1] (50/50)
        uint256[] memory pYes = new uint256[](2);
        pYes[0] = 1;
        pYes[1] = 0;
        uint256[] memory pSplit = new uint256[](2);
        pSplit[0] = 1;
        pSplit[1] = 1;

        vm.startPrank(UMA_CTF_ADAPTER);
        ICTF(CTF).reportPayouts(QID_A, pYes);
        ICTF(CTF).reportPayouts(QID_B, pSplit);
        vm.stopPrank();

        assertEq(ICTF(CTF).payoutDenominator(COND_B), 2);
        assertEq(ICTF(CTF).payoutNumerators(COND_B, 0), 1);
        assertEq(ICTF(CTF).payoutNumerators(COND_B, 1), 1);

        // Compute exact pair payout for 10e6 YES(B) + 10e6 NO(A)
        uint256 yesB = (10e6 * ICTF(CTF).payoutNumerators(COND_B, 0)) / ICTF(CTF).payoutDenominator(COND_B);
        uint256 noA = (10e6 * ICTF(CTF).payoutNumerators(COND_A, 1)) / ICTF(CTF).payoutDenominator(COND_A);
        assertEq(yesB + noA, 5_000_000);
    }

    function test_Recipe3_GlobalBurnOnRedeem() public {
        deal(USDC_E, trader, 15e6);
        vm.startPrank(trader);
        IERC20(USDC_E).approve(CTF, type(uint256).max);
        ICTF(CTF).splitPosition(USDC_E, bytes32(0), COND_A, _partition(), 15e6);
        vm.stopPrank();

        uint256[] memory pNo = new uint256[](2);
        pNo[0] = 0;
        pNo[1] = 1;
        vm.prank(UMA_CTF_ADAPTER);
        ICTF(CTF).reportPayouts(QID_A, pNo);

        vm.prank(trader);
        ICTF(CTF).redeemPositions(USDC_E, bytes32(0), COND_A, _partition());

        // Entire balance of both YES and NO burned in one call
        assertEq(ICTF(CTF).balanceOf(trader, _posId(COND_A, 1)), 0);
        assertEq(ICTF(CTF).balanceOf(trader, _posId(COND_A, 2)), 0);
        assertEq(IERC20(USDC_E).balanceOf(trader), 15e6);
    }

    function test_Recipe4_OddAmountDust() public {
        uint256[] memory pSplit = new uint256[](2);
        pSplit[0] = 1;
        pSplit[1] = 1;
        vm.startPrank(UMA_CTF_ADAPTER);
        ICTF(CTF).reportPayouts(QID_A, pSplit);
        ICTF(CTF).reportPayouts(QID_B, pSplit);
        vm.stopPrank();

        uint256 amount = 10_000_001;
        uint256 yesB = (amount * ICTF(CTF).payoutNumerators(COND_B, 0)) / ICTF(CTF).payoutDenominator(COND_B);
        uint256 noA = (amount * ICTF(CTF).payoutNumerators(COND_A, 1)) / ICTF(CTF).payoutDenominator(COND_A);
        assertEq(yesB + noA, 10_000_000);
    }

    function test_Recipe5_WrongOracleReverts() public {
        uint256[] memory pYes = new uint256[](2);
        pYes[0] = 1;
        pYes[1] = 0;
        vm.prank(trader);
        vm.expectRevert();
        ICTF(CTF).reportPayouts(QID_A, pYes);
    }

    function test_Recipe6_OOv3BondAndDispute() public {
        IOOV3 oov3 = IOOV3(OOV3);
        assertEq(oov3.getMinimumBond(USDC_E), 500e6);

        address asserter = makeAddr("asserter");
        address disputer = makeAddr("disputer");
        deal(USDC_E, asserter, 1000e6);
        deal(USDC_E, disputer, 1000e6);

        uint64 liveness = oov3.defaultLiveness();
        vm.startPrank(asserter);
        IERC20(USDC_E).approve(OOV3, type(uint256).max);

        // ASSERT_TRUTH must revert (deprecated on Polygon)
        vm.expectRevert("Unsupported identifier");
        oov3.assertTruth(
            bytes("PolyStrip test claim 1"),
            asserter,
            address(0),
            address(0),
            liveness,
            IERC20(USDC_E),
            500e6,
            ASSERT_TRUTH,
            bytes32(0)
        );

        // Bond below 500e6 must revert
        vm.expectRevert("Bond amount too low");
        oov3.assertTruth(
            bytes("PolyStrip test claim 2"),
            asserter,
            address(0),
            address(0),
            liveness,
            IERC20(USDC_E),
            499e6,
            ASSERT_TRUTH2,
            bytes32(0)
        );

        // Valid assertion with ASSERT_TRUTH2 and 500e6 bond
        uint256 storeBefore = IERC20(USDC_E).balanceOf(UMA_STORE);
        bytes32 assertionId = oov3.assertTruth(
            bytes("PolyStrip test claim 3"),
            asserter,
            address(0),
            address(0),
            liveness,
            IERC20(USDC_E),
            500e6,
            ASSERT_TRUTH2,
            bytes32(0)
        );
        vm.stopPrank();

        // Disputer challenges
        vm.startPrank(disputer);
        IERC20(USDC_E).approve(OOV3, type(uint256).max);
        oov3.disputeAssertion(assertionId, disputer);
        vm.stopPrank();

        // Mock DVM vote returning 0 (assertion is false -> disputer wins)
        vm.mockCall(
            oov3.cachedOracle(),
            abi.encodeWithSignature("getPrice(bytes32,uint256,bytes)"),
            abi.encode(int256(0))
        );
        oov3.settleAssertion(assertionId);

        assertEq(IERC20(USDC_E).balanceOf(disputer), 1250e6);
        assertEq(IERC20(USDC_E).balanceOf(asserter), 500e6);
        assertEq(IERC20(USDC_E).balanceOf(UMA_STORE) - storeBefore, 250e6);
    }
}
