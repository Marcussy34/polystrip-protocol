// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {LegacyCtfAdapter, IConditionalTokens} from "../../src/adapters/LegacyCtfAdapter.sol";
import {FastChallengeArbitrator} from "../../src/arbitrators/FastChallengeArbitrator.sol";
import {UmaOov3Arbitrator} from "../../src/arbitrators/UmaOov3Arbitrator.sol";
import {ImplicationRegistry} from "../../src/ImplicationRegistry.sol";
import {TranchedCreditVault} from "../../src/TranchedCreditVault.sol";
import {PolyStripVault} from "../../src/PolyStripVault.sol";
import {IntentUnwindRouter} from "../../src/IntentUnwindRouter.sol";
import {MockLendingVault} from "../../src/mocks/MockLendingVault.sol";
import {PSpreadToken} from "../../src/tokens/PSpreadToken.sol";

interface IPolygonCTF is IConditionalTokens {
    function splitPosition(
        address collateralToken,
        bytes32 parentCollectionId,
        bytes32 conditionId,
        uint256[] calldata partition,
        uint256 amount
    ) external;
    function setApprovalForAll(address operator, bool approved) external;
    function reportPayouts(bytes32 questionId, uint256[] calldata payouts) external;
}

interface IOOV3Fork {
    function cachedOracle() external view returns (address);
    function settleAssertion(bytes32 assertionId) external;
}

/// @title PolyStripForkTest
/// @notice Core L2 fork suite pinned to Polygon Mainnet block 98,393,649 against real Polymarket V1 CTF & UMA OOv3.
contract PolyStripForkTest is Test {
    uint256 internal constant FORK_BLOCK = 98_393_649;

    address internal constant USDC_E = 0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174;
    address internal constant CTF = 0x4D97DCd97eC945f40cF65F87097ACe5EA0476045;
    address internal constant UMA_CTF_ADAPTER = 0x65070BE91477460D8A7AeEb94ef92fe056C2f2A7;
    address internal constant OOV3 = 0x5953f2538F613E05bAED8A5AeFa8e6622467AD3D;
    address internal constant UMA_STORE = 0xE58480CA74f1A819faFd777BEDED4E2D5629943d;

    // Dec 4 ETH ladder fixtures (PRD Appendix B1)
    bytes32 internal constant COND_1600 = 0x47026710169d42bf8441818f602fb7a22cb2315c0176ac244bfa67b4a29f7327;
    bytes32 internal constant QID_1600 = 0x3d36b89b7c81379bb1e98b90248eb9fe19d9e35bc74a31d8f35114acaf7920db;
    bytes32 internal constant COND_1700 = 0xaa351d6332dc6833e13c64a78b6fea1872e8af06eb1cd31f5db5575529e57aba;
    bytes32 internal constant QID_1700 = 0x73baf14d38c39cb7858def7ad480134539dabfc3ba5ff34af98aa04610b6104f;
    bytes32 internal constant COND_1800 = 0x6147c5711c6558bbf8accffacdf89710d99016580b91c3eb6c54f17f7fced265;
    bytes32 internal constant QID_1800 = 0xfd31ff0a2461917f1cc01a2617b184f895a6ffed3b7fad0f89353eef6fad80cb;

    LegacyCtfAdapter internal adapter;
    FastChallengeArbitrator internal arb;
    TranchedCreditVault internal creditVault;
    ImplicationRegistry internal registry;
    PolyStripVault internal vault;
    IntentUnwindRouter internal router;

    uint256 internal quoteSignerPk = uint256(keccak256("polystrip-quote-signer-v1"));
    address internal quoteSigner;
    uint256 internal rulingSignerPk = uint256(keccak256("polystrip-ruling-signer-v1"));
    address internal rulingSigner;
    uint256 internal traderPk = uint256(keccak256("polystrip-trader-v1"));
    address internal trader;

    address internal seniorLp = makeAddr("polystrip-seniorLp-v1");
    address internal juniorLp = makeAddr("polystrip-juniorLp-v1");
    address internal proposer = makeAddr("polystrip-proposer-v1");
    address internal hunter = makeAddr("polystrip-hunter-v1");
    address internal solver = makeAddr("polystrip-solver-v1");

    function setUp() public {
        string memory rpc = vm.envOr("POLYGON_ARCHIVE_RPC", string("https://polygon.drpc.org"));
        vm.createSelectFork(rpc, FORK_BLOCK);

        quoteSigner = vm.addr(quoteSignerPk);
        rulingSigner = vm.addr(rulingSignerPk);
        trader = vm.addr(traderPk);

        adapter = new LegacyCtfAdapter(CTF, USDC_E);
        arb = new FastChallengeArbitrator(5e6, rulingSigner);
        creditVault = new TranchedCreditVault(USDC_E, 1_000e6, 1_000, 8_500);
        registry = new ImplicationRegistry(
            USDC_E, address(adapter), address(arb), address(creditVault), quoteSigner, 300, 9 days, 20_000
        );
        vault = new PolyStripVault(
            USDC_E, CTF, address(adapter), address(registry), address(creditVault), 1e17, 25, 5e6
        );
        router = new IntentUnwindRouter(USDC_E, address(vault));

        adapter.setVault(address(vault));
        arb.setRegistry(address(registry));
        registry.setVault(address(vault));
        creditVault.setPolyStripVault(address(vault));

        // Seed Senior $350 and Junior $150 on fork
        deal(USDC_E, seniorLp, 350e6);
        deal(USDC_E, juniorLp, 150e6);
        vm.startPrank(seniorLp);
        IERC20(USDC_E).approve(address(creditVault.sPolyUSDC()), type(uint256).max);
        creditVault.sPolyUSDC().deposit(350e6, seniorLp);
        vm.stopPrank();
        vm.startPrank(juniorLp);
        IERC20(USDC_E).approve(address(creditVault.jPolyUSDC()), type(uint256).max);
        creditVault.jPolyUSDC().deposit(150e6, juniorLp);
        vm.stopPrank();
    }

    function _partition() internal pure returns (uint256[] memory sets) {
        sets = new uint256[](2);
        sets[0] = 1;
        sets[1] = 2;
    }

    function _signQuote(ImplicationRegistry reg, ImplicationRegistry.ClobQuote memory q)
        internal
        view
        returns (bytes memory)
    {
        bytes32 structHash =
            keccak256(abi.encode(reg.CLOB_QUOTE_TYPEHASH(), q.edgeId, q.askYesB, q.askNoA, q.observedAt));
        bytes32 domainSep = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("PolyStripRegistry"),
                keccak256("1"),
                block.chainid,
                address(reg)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(quoteSignerPk, keccak256(abi.encodePacked("\x19\x01", domainSep, structHash)));
        return abi.encodePacked(r, s, v);
    }

    function _activatePair(bytes32 condA, bytes32 condB, uint256 cap) internal returns (bytes32 edgeId) {
        deal(USDC_E, proposer, 20e6);
        vm.startPrank(proposer);
        IERC20(USDC_E).approve(address(registry), type(uint256).max);
        uint64 endT = uint64(block.timestamp) + 2 days;
        edgeId = registry.proposeEdge(condA, condB, endT, endT, 2 days, keccak256("ev"));
        vm.stopPrank();

        uint64 newTs = uint64(block.timestamp) + 301;
        vm.warp(newTs);
        ImplicationRegistry.ClobQuote memory q = ImplicationRegistry.ClobQuote({
            edgeId: edgeId,
            askYesB: 0.200e6,
            askNoA: 0.990e6,
            observedAt: newTs
        });
        bytes memory sig = _signQuote(registry, q);
        vm.prank(proposer);
        registry.activateEdge(edgeId, cap, q, sig);
    }

    function _mintRealPair(address who, bytes32 condA, bytes32 condB, uint256 amount) internal {
        deal(USDC_E, who, IERC20(USDC_E).balanceOf(who) + amount * 2);
        vm.startPrank(who);
        IERC20(USDC_E).approve(CTF, type(uint256).max);
        IPolygonCTF(CTF).splitPosition(USDC_E, bytes32(0), condA, _partition(), amount);
        IPolygonCTF(CTF).splitPosition(USDC_E, bytes32(0), condB, _partition(), amount);
        IPolygonCTF(CTF).setApprovalForAll(address(vault), true);
        vm.stopPrank();
    }

    function _report(bytes32 qid, uint256 y, uint256 n) internal {
        uint256[] memory p = new uint256[](2);
        p[0] = y;
        p[1] = n;
        vm.prank(UMA_CTF_ADAPTER);
        IPolygonCTF(CTF).reportPayouts(qid, p);
    }

    /// @notice PRD 9.1 #1: Two edges sharing COND_1800; Edge 1 settles (global CTF burn), Edge 2 still settles cleanly.
    function test_GlobalRedeemVirtualization() public {
        bytes32 edge1 = _activatePair(COND_1800, COND_1600, 100e6);
        bytes32 edge2 = _activatePair(COND_1800, COND_1700, 100e6);

        _mintRealPair(trader, COND_1800, COND_1600, 10e6);
        _mintRealPair(trader, COND_1800, COND_1700, 10e6);

        vm.startPrank(trader);
        vault.strip(edge1, 10e6, 0);
        vault.strip(edge2, 10e6, 0);
        vm.stopPrank();

        // Resolve: 1800=NO, 1700=YES, 1600=YES (ETH = $1,750 -> both ranges hit!)
        _report(QID_1800, 0, 1);
        _report(QID_1700, 1, 0);
        _report(QID_1600, 1, 0);

        vault.settleEdge(edge1);
        (, uint256 posNo1800) = adapter.getPositionIds(COND_1800);
        assertEq(IConditionalTokens(CTF).balanceOf(address(adapter), posNo1800), 0); // globally burned!

        // Edge 2 still settles cleanly from cached payoutPerShare
        vault.settleEdge(edge2);

        vm.startPrank(trader);
        assertEq(vault.claimSpread(edge1, 10e6), 10e6);
        assertEq(vault.claimSpread(edge2, 10e6), 10e6);
        vm.stopPrank();
    }

    /// @notice PRD 9.1 #2: Asymmetric 50/50 split (A=YES, B=50/50 -> P_realized=$5) absorbed by jPolyUSDC; sPolyUSDC stays whole.
    function test_AsymmetricFiftyFiftySplitSolvency() public {
        bytes32 edgeId = _activatePair(COND_1800, COND_1600, 100e6);
        _mintRealPair(trader, COND_1800, COND_1600, 10e6);

        uint256 seniorShareBefore = creditVault.sPolyUSDC().convertToAssets(1e12);
        uint256 juniorBefore = creditVault.juniorAssets();

        vm.prank(trader);
        vault.strip(edgeId, 10e6, 0);

        _report(QID_1800, 1, 0); // A = YES -> NO(A) pays $0
        _report(QID_1600, 1, 1); // B = 50/50 -> YES(B) pays $5
        vault.settleEdge(edgeId);

        assertEq(juniorBefore - creditVault.juniorAssets(), 5_000_000);
        assertGe(creditVault.sPolyUSDC().convertToAssets(1e12), seniorShareBefore);
    }

    /// @notice PRD 9.1 #3: Warmup cap=0 blocks strip(), and $0.92 CLOB sanity check blocks activating broken $0.50 pair.
    function test_WarmupBlocksMevDrain() public {
        deal(USDC_E, proposer, 10e6);
        vm.startPrank(proposer);
        IERC20(USDC_E).approve(address(registry), type(uint256).max);
        uint64 endT = uint64(block.timestamp) + 2 days;
        bytes32 edgeId = registry.proposeEdge(COND_1800, COND_1600, endT, endT, 2 days, keccak256("ev"));
        vm.stopPrank();

        _mintRealPair(trader, COND_1800, COND_1600, 10e6);
        vm.prank(trader);
        vm.expectRevert(PolyStripVault.EdgeNotActive.selector);
        vault.strip(edgeId, 10e6, 0);

        uint64 newTs = uint64(block.timestamp) + 301;
        vm.warp(newTs);
        ImplicationRegistry.ClobQuote memory broken = ImplicationRegistry.ClobQuote({
            edgeId: edgeId,
            askYesB: 0.25e6,
            askNoA: 0.25e6,
            observedAt: newTs
        });
        bytes memory brokenSig = _signQuote(registry, broken);
        vm.prank(proposer);
        vm.expectRevert(ImplicationRegistry.PairPricedAsBroken.selector);
        registry.activateEdge(edgeId, 50e6, broken, brokenSig);
    }

    /// @notice PRD 9.1 #4: Production UmaOov3Arbitrator against real Polygon OptimisticOracleV3 (ASSERT_TRUTH2, $500 bond).
    function test_UmaOov3ProductionArbitration() public {
        UmaOov3Arbitrator prodArb = new UmaOov3Arbitrator(OOV3, USDC_E, 500e6);
        ImplicationRegistry prodReg = new ImplicationRegistry(
            USDC_E, address(adapter), address(prodArb), address(creditVault), quoteSigner, 7200, 90 days, 10_000
        );
        prodArb.setRegistry(address(prodReg));

        deal(USDC_E, proposer, 1000e6);
        deal(USDC_E, hunter, 1000e6);

        vm.startPrank(proposer);
        IERC20(USDC_E).approve(address(prodReg), type(uint256).max);
        uint64 endT = uint64(block.timestamp) + 2 days;
        bytes32 edgeId = prodReg.proposeEdge(COND_1800, COND_1600, endT, endT, 2 days, keccak256("trap"));
        vm.stopPrank();

        uint256 storeBefore = IERC20(USDC_E).balanceOf(UMA_STORE);
        vm.startPrank(hunter);
        IERC20(USDC_E).approve(address(prodReg), type(uint256).max);
        bytes32 assertionId = prodReg.challengeEdge(edgeId, keccak256("witness"));
        vm.stopPrank();

        // Mock DVM vote: assertion is FALSE -> Hunter wins
        vm.mockCall(
            IOOV3Fork(OOV3).cachedOracle(),
            abi.encodeWithSignature("getPrice(bytes32,uint256,bytes)"),
            abi.encode(int256(0))
        );
        IOOV3Fork(OOV3).settleAssertion(assertionId);
        prodReg.resolveChallenge(edgeId);

        assertEq(uint8(prodReg.getEdge(edgeId).state), uint8(ImplicationRegistry.EdgeState.REJECTED));
        assertEq(IERC20(USDC_E).balanceOf(UMA_STORE) - storeBefore, 250e6);

        vm.prank(hunter);
        prodArb.claimBond();
        assertEq(IERC20(USDC_E).balanceOf(hunter), 1250e6); // +250e6 net
        assertEq(IERC20(USDC_E).balanceOf(proposer), 500e6); // -500e6 net
    }

    /// @notice PRD 9.1 #5: 45% flash crash liquidates 2x MockLendingVault while PolyStrip pSpread survives untouched.
    function test_FlashCrashZeroLiquidationVsMorpho2x() public {
        bytes32 edgeId = _activatePair(COND_1800, COND_1600, 100e6);
        _mintRealPair(trader, COND_1800, COND_1600, 10e6);

        MockLendingVault lending = new MockLendingVault(1_150_000); // $1.15 initial pair price
        vm.startPrank(trader);
        lending.openLoan(10e6, 5_750_000); // 50% LTV (2x leverage)
        vault.strip(edgeId, 10e6, 0);
        vm.stopPrank();

        // Trigger -45% flash crash ($1.15 -> $0.6325)
        lending.setMockPrice(632_500);
        lending.liquidate(trader);
        (,, bool isLiq) = lending.loans(trader);
        assertTrue(isLiq);

        // PolyStrip position is completely untouched and still settles in full
        _report(QID_1800, 0, 1);
        _report(QID_1600, 1, 0);
        vault.settleEdge(edgeId);
        vm.prank(trader);
        assertEq(vault.claimSpread(edgeId, 10e6), 10e6);
    }

    /// @notice VLT-3: All 9 rows of Appendix C Table C2 on real Polygon CTF.
    function test_PayoutMatrixAllNineStates() public {
        uint256[9] memory aY = [uint256(0), 0, 0, 1, 1, 1, 1, 1, 1];
        uint256[9] memory aN = [uint256(1), 1, 1, 1, 1, 1, 0, 0, 0];
        uint256[9] memory bY = [uint256(0), 1, 1, 0, 1, 1, 0, 1, 1];
        uint256[9] memory bN = [uint256(1), 1, 0, 1, 1, 0, 1, 1, 0];
        uint256[9] memory expShortfall = [uint256(0), 0, 0, 5e6, 0, 0, 10e6, 5e6, 0];
        uint256[9] memory expSpread = [uint256(0), 5e6, 10e6, 0, 0, 5e6, 0, 0, 0];

        bytes32 edgeId = _activatePair(COND_1800, COND_1600, 100e6);
        _mintRealPair(trader, COND_1800, COND_1600, 10e6);
        vm.prank(trader);
        vault.strip(edgeId, 10e6, 0);

        for (uint256 i = 0; i < 9; i++) {
            uint256 snap = vm.snapshotState();
            uint256 junBefore = creditVault.juniorAssets();

            _report(QID_1800, aY[i], aN[i]);
            _report(QID_1600, bY[i], bN[i]);
            vault.settleEdge(edgeId);

            if (expShortfall[i] > 0) {
                assertEq(junBefore - creditVault.juniorAssets(), expShortfall[i]);
            }
            vm.prank(trader);
            uint256 claimed = vault.claimSpread(edgeId, 10e6);
            assertEq(claimed, expSpread[i]);
            vm.revertToState(snap);
        }
    }

    /// @notice IUR-3: Trader has 0 native gas; signs EIP-712 UnwindIntent + ERC-2612 permit; Solver fills atomically.
    function test_FillUnwind_TraderHasNoGas() public {
        bytes32 edgeId = _activatePair(COND_1800, COND_1600, 100e6);
        _mintRealPair(trader, COND_1800, COND_1600, 10e6);
        vm.prank(trader);
        vault.strip(edgeId, 10e6, 0);

        // Ensure trader has 0 native POL
        vm.deal(trader, 0);
        uint256 traderUsdcBefore = IERC20(USDC_E).balanceOf(trader);

        IntentUnwindRouter.UnwindIntent memory intent = IntentUnwindRouter.UnwindIntent({
            trader: trader,
            edgeId: edgeId,
            spreadAmount: 10e6,
            minUsdcOut: 1_300_000,
            deadline: block.timestamp + 600,
            nonce: 42
        });

        // Sign UnwindIntent
        bytes32 intentStructHash = keccak256(
            abi.encode(
                router.UNWIND_INTENT_TYPEHASH(),
                intent.trader,
                intent.edgeId,
                intent.spreadAmount,
                intent.minUsdcOut,
                intent.deadline,
                intent.nonce
            )
        );
        bytes32 routerDomain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("PolyStripUnwindRouter"),
                keccak256("1"),
                block.chainid,
                address(router)
            )
        );
        (uint8 iv, bytes32 ir, bytes32 is_) =
            vm.sign(traderPk, keccak256(abi.encodePacked("\x19\x01", routerDomain, intentStructHash)));
        bytes memory intentSig = abi.encodePacked(ir, is_, iv);

        // Sign ERC-2612 Permit on PSpreadToken
        PSpreadToken spread = PSpreadToken(vault.getSpreadToken(edgeId));
        bytes32 permitTypehash =
            keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
        bytes32 permitStruct = keccak256(
            abi.encode(permitTypehash, trader, address(router), intent.spreadAmount, spread.nonces(trader), intent.deadline)
        );
        (uint8 pv, bytes32 pr, bytes32 ps) =
            vm.sign(traderPk, keccak256(abi.encodePacked("\x19\x01", spread.DOMAIN_SEPARATOR(), permitStruct)));

        IntentUnwindRouter.PermitSig memory permitSig =
            IntentUnwindRouter.PermitSig({deadline: intent.deadline, v: pv, r: pr, s: ps});

        // Solver fills unwind
        deal(USDC_E, solver, 20e6);
        vm.startPrank(solver);
        IERC20(USDC_E).approve(address(router), type(uint256).max);
        router.fillUnwind(intent, intentSig, permitSig, 1_300_000);
        vm.stopPrank();

        assertEq(trader.balance, 0);
        assertEq(IERC20(USDC_E).balanceOf(trader) - traderUsdcBefore, 1_300_000);
        assertEq(spread.balanceOf(trader), 0);
        assertEq(IERC20(USDC_E).balanceOf(address(router)), 0);
    }
}
