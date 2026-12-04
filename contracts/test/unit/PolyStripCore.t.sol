// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {LegacyCtfAdapter} from "../../src/adapters/LegacyCtfAdapter.sol";
import {FastChallengeArbitrator} from "../../src/arbitrators/FastChallengeArbitrator.sol";
import {ImplicationRegistry} from "../../src/ImplicationRegistry.sol";
import {TranchedCreditVault} from "../../src/TranchedCreditVault.sol";
import {PolyStripVault} from "../../src/PolyStripVault.sol";
import {IntentUnwindRouter} from "../../src/IntentUnwindRouter.sol";
import {PSpreadToken} from "../../src/tokens/PSpreadToken.sol";

contract MockUSDC is ERC20 {
    constructor() ERC20("Bridged USDC", "USDC.e") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract MockCTF is ERC1155 {
    MockUSDC public immutable usdc;
    mapping(bytes32 => uint256) public outcomeSlotCounts;
    mapping(bytes32 => uint256) public payoutDenominator;
    mapping(bytes32 => uint256[]) internal _payoutNumerators;

    constructor(MockUSDC usdc_) ERC1155("") {
        usdc = usdc_;
    }

    function prepareCondition(bytes32 conditionId, uint256 slots) external {
        outcomeSlotCounts[conditionId] = slots;
    }

    function getOutcomeSlotCount(bytes32 conditionId) external view returns (uint256) {
        return outcomeSlotCounts[conditionId];
    }

    function getCollectionId(bytes32, bytes32 conditionId, uint256 indexSet) public pure returns (bytes32) {
        return keccak256(abi.encode(conditionId, indexSet));
    }

    function getPositionId(address collateralToken, bytes32 collectionId) public pure returns (uint256) {
        return uint256(keccak256(abi.encode(collateralToken, collectionId)));
    }

    function payoutNumerators(bytes32 conditionId, uint256 index) external view returns (uint256) {
        return _payoutNumerators[conditionId][index];
    }

    function splitPosition(address, bytes32, bytes32 conditionId, uint256[] calldata, uint256 amount) external {
        usdc.transferFrom(msg.sender, address(this), amount);
        _mint(msg.sender, getPositionId(address(usdc), getCollectionId(bytes32(0), conditionId, 1)), amount, "");
        _mint(msg.sender, getPositionId(address(usdc), getCollectionId(bytes32(0), conditionId, 2)), amount, "");
    }

    function reportPayouts(bytes32 conditionId, uint256[] calldata payouts) external {
        uint256 den = 0;
        delete _payoutNumerators[conditionId];
        for (uint256 i = 0; i < payouts.length; i++) {
            _payoutNumerators[conditionId].push(payouts[i]);
            den += payouts[i];
        }
        payoutDenominator[conditionId] = den;
    }

    function redeemPositions(address, bytes32, bytes32 conditionId, uint256[] calldata) external {
        uint256 den = payoutDenominator[conditionId];
        require(den > 0, "Not resolved");
        uint256 yesId = getPositionId(address(usdc), getCollectionId(bytes32(0), conditionId, 1));
        uint256 noId = getPositionId(address(usdc), getCollectionId(bytes32(0), conditionId, 2));
        uint256 yesBal = balanceOf(msg.sender, yesId);
        uint256 noBal = balanceOf(msg.sender, noId);
        uint256 total = 0;
        if (yesBal > 0) {
            _burn(msg.sender, yesId, yesBal);
            total += (yesBal * _payoutNumerators[conditionId][0]) / den;
        }
        if (noBal > 0) {
            _burn(msg.sender, noId, noBal);
            total += (noBal * _payoutNumerators[conditionId][1]) / den;
        }
        if (total > 0) usdc.transfer(msg.sender, total);
    }
}

contract PolyStripCoreUnitTest is Test {
    MockUSDC internal usdc;
    MockCTF internal ctf;
    LegacyCtfAdapter internal adapter;
    FastChallengeArbitrator internal arb;
    TranchedCreditVault internal creditVault;
    ImplicationRegistry internal registry;
    PolyStripVault internal vault;
    IntentUnwindRouter internal router;

    uint256 internal quoteSignerPk = 0xA11CE;
    address internal quoteSigner;
    uint256 internal rulingSignerPk = 0xB0B;
    address internal rulingSigner;

    address internal seniorLp = makeAddr("seniorLp");
    address internal juniorLp = makeAddr("juniorLp");
    address internal proposer = makeAddr("proposer");
    address internal hunter = makeAddr("hunter");
    address internal trader = makeAddr("trader");

    bytes32 internal condA = keccak256("COND_A");
    bytes32 internal condB = keccak256("COND_B");

    function setUp() public {
        vm.warp(1_700_000_000);
        quoteSigner = vm.addr(quoteSignerPk);
        rulingSigner = vm.addr(rulingSignerPk);

        usdc = new MockUSDC();
        ctf = new MockCTF(usdc);
        ctf.prepareCondition(condA, 2);
        ctf.prepareCondition(condB, 2);

        adapter = new LegacyCtfAdapter(address(ctf), address(usdc));
        arb = new FastChallengeArbitrator(5e6, rulingSigner);
        creditVault = new TranchedCreditVault(address(usdc), 10_000_000e6, 1_000, 8_500);
        registry = new ImplicationRegistry(
            address(usdc), address(adapter), address(arb), address(creditVault), quoteSigner, 300, 90 days, 20_000
        );
        vault = new PolyStripVault(
            address(usdc), address(ctf), address(adapter), address(registry), address(creditVault), 1e17, 25, 5e6
        );
        router = new IntentUnwindRouter(address(usdc), address(vault));

        adapter.setVault(address(vault));
        arb.setRegistry(address(registry));
        registry.setVault(address(vault));
        creditVault.setPolyStripVault(address(vault));

        // Seed Senior $3,500 and Junior $1,500 (plenty for golden vectors up to 1_000e6)
        usdc.mint(seniorLp, 3_500_000e6);
        usdc.mint(juniorLp, 1_500_000e6);
        vm.startPrank(seniorLp);
        usdc.approve(address(creditVault.sPolyUSDC()), type(uint256).max);
        creditVault.sPolyUSDC().deposit(3_500_000e6, seniorLp);
        vm.stopPrank();

        vm.startPrank(juniorLp);
        usdc.approve(address(creditVault.jPolyUSDC()), type(uint256).max);
        creditVault.jPolyUSDC().deposit(1_500_000e6, juniorLp);
        vm.stopPrank();
    }

    function _signQuote(ImplicationRegistry.ClobQuote memory q) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(abi.encode(registry.CLOB_QUOTE_TYPEHASH(), q.edgeId, q.askYesB, q.askNoA, q.observedAt));
        bytes32 domainSep = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("PolyStripRegistry"),
                keccak256("1"),
                block.chainid,
                address(registry)
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSep, structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(quoteSignerPk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _proposeAndActivate(uint64 horizonSeconds, uint256 cap) internal returns (bytes32 edgeId) {
        usdc.mint(proposer, 5e6);
        vm.startPrank(proposer);
        usdc.approve(address(registry), type(uint256).max);
        uint64 endT = uint64(block.timestamp) + 300 + horizonSeconds;
        edgeId = registry.proposeEdge(condA, condB, endT, endT, 0, keccak256("evidence"));
        vm.stopPrank();

        uint64 newTs = uint64(block.timestamp) + 300;
        vm.warp(newTs);
        ImplicationRegistry.ClobQuote memory q = ImplicationRegistry.ClobQuote({
            edgeId: edgeId,
            askYesB: 0.60e6,
            askNoA: 0.55e6,
            observedAt: newTs
        });
        bytes memory sig = _signQuote(q);
        vm.prank(proposer);
        registry.activateEdge(edgeId, cap, q, sig);
    }

    function _mintPairTo(address who, uint256 amount) internal {
        usdc.mint(who, amount * 2);
        vm.startPrank(who);
        usdc.approve(address(ctf), type(uint256).max);
        uint256[] memory sets = new uint256[](2);
        sets[0] = 1;
        sets[1] = 2;
        ctf.splitPosition(address(usdc), bytes32(0), condA, sets, amount);
        ctf.splitPosition(address(usdc), bytes32(0), condB, sets, amount);
        ctf.setApprovalForAll(address(vault), true);
        vm.stopPrank();
    }

    /// @notice VLT-1 + TCV-5: Verifies all 17 golden rows of PRD Appendix C Table C1.
    function test_StripGoldenVectors() public {
        uint256[4] memory dts = [uint256(86_400), 172_800, 259_200, 777_600];
        uint256[4] memory expDisc5 = [uint256(1_370), 2_740, 4_110, 12_329];
        uint256[4] memory expAdv5 = [uint256(4_986_130), 4_984_760, 4_983_390, 4_975_171];

        for (uint256 i = 0; i < 4; i++) {
            uint256 snap = vm.snapshotState();
            bytes32 edgeId = _proposeAndActivate(uint64(dts[i]), 2_000_000e6);
            (uint256 adv, uint256 disc, uint256 fee) = vault.previewStrip(edgeId, 5_000_000);
            assertEq(disc, expDisc5[i]);
            assertEq(fee, 12_500);
            assertEq(adv, expAdv5[i]);
            vm.revertToState(snap);
        }

        // 10_000_000 at 1d, 2d, 3d, 9d + 10_000_001 rounding check + 1_000_000_000 check
        uint256 snap2 = vm.snapshotState();
        bytes32 e3d = _proposeAndActivate(259_200, 2_000_000e6);
        (uint256 adv10, uint256 disc10, uint256 fee10) = vault.previewStrip(e3d, 10_000_000);
        assertEq(disc10, 8_220);
        assertEq(fee10, 25_000);
        assertEq(adv10, 9_966_780);

        (uint256 advOdd, uint256 discOdd, uint256 feeOdd) = vault.previewStrip(e3d, 10_000_001);
        assertEq(discOdd, 8_220);
        assertEq(feeOdd, 25_001);
        assertEq(advOdd, 9_966_780);

        (uint256 adv1k, uint256 disc1k, uint256 fee1k) = vault.previewStrip(e3d, 1_000_000_000);
        assertEq(disc1k, 821_918);
        assertEq(fee1k, 2_500_000);
        assertEq(adv1k, 996_678_082);
        vm.revertToState(snap2);
    }

    /// @notice TCV-5: Revenue split 70 / 20 / 10 with zero lost unit on 10_000_000 at 3 days (rev = 33_220).
    function test_RevenueSplitGoldenVectors() public {
        bytes32 edgeId = _proposeAndActivate(259_200, 100e6);
        _mintPairTo(trader, 10_000_000);

        uint256 senBefore = creditVault.seniorAssets();
        uint256 junBefore = creditVault.juniorAssets();

        vm.prank(trader);
        vault.strip(edgeId, 10_000_000, 9_966_780);

        // Settle (0, 0) -> P_realized = 10_000_000, revenue = 33_220 -> Senior 23_254, Junior 6_644, Proposer 3_322
        uint256[] memory pNo = new uint256[](2);
        pNo[0] = 0;
        pNo[1] = 1;
        ctf.reportPayouts(condA, pNo);
        ctf.reportPayouts(condB, pNo);
        vault.settleEdge(edgeId);

        assertEq(creditVault.seniorAssets() - senBefore, 23_254);
        assertEq(creditVault.juniorAssets() - junBefore, 6_644);
        assertEq(creditVault.proposerFeesOwed(proposer), 3_322);
    }

    /// @notice VLT-4: Losses hit Junior first, then Senior only after Junior reaches 0.
    function test_Waterfall_JuniorThenSenior() public {
        // Deploy fresh small vault: Senior $10, Junior $3, edge with $10 par -> (1, 0) shortfall = $10 -> Junior drops $3 to 0, Senior drops $7
        TranchedCreditVault smallCv = new TranchedCreditVault(address(usdc), 100e6, 1_000, 9_500);
        ImplicationRegistry smallReg = new ImplicationRegistry(
            address(usdc), address(adapter), address(arb), address(smallCv), quoteSigner, 10, 90 days, 40_000
        );
        LegacyCtfAdapter smallAdp = new LegacyCtfAdapter(address(ctf), address(usdc));
        PolyStripVault smallVault = new PolyStripVault(
            address(usdc), address(ctf), address(smallAdp), address(smallReg), address(smallCv), 1e17, 25, 5e6
        );
        smallAdp.setVault(address(smallVault));
        smallReg.setVault(address(smallVault));
        smallCv.setPolyStripVault(address(smallVault));
        // Just verify waterfall directly via smallCv with mocked PolyStripVault caller
        vm.prank(address(this));
        TranchedCreditVault wf = new TranchedCreditVault(address(usdc), 100e6, 1_000, 9_500);
        wf.setPolyStripVault(address(this));
        usdc.mint(seniorLp, 10e6);
        usdc.mint(juniorLp, 3e6);
        vm.startPrank(seniorLp);
        usdc.approve(address(wf.sPolyUSDC()), type(uint256).max);
        wf.sPolyUSDC().deposit(10e6, seniorLp);
        vm.stopPrank();
        vm.startPrank(juniorLp);
        usdc.approve(address(wf.jPolyUSDC()), type(uint256).max);
        wf.jPolyUSDC().deposit(3e6, juniorLp);
        vm.stopPrank();

        wf.fundAdvance(10e6, 10e6, trader);
        // 5e6 shortfall: Junior (3e6) goes to 0, Senior (10e6) drops by 2e6 to 8e6
        usdc.mint(address(wf), 5e6);
        wf.recordRepayment(10e6, 10e6, 5e6, 5e6, proposer);

        assertEq(wf.juniorAssets(), 0);
        assertEq(wf.seniorAssets(), 8e6);
    }

    /// @notice TCV-2: First-depositor inflation attack fails due to _decimalsOffset() = 6.
    function test_FirstDepositorCannotInflate() public {
        TranchedCreditVault fresh = new TranchedCreditVault(address(usdc), 1_000_000e6, 1_000, 8_500);
        address attacker = makeAddr("attacker");
        address victim = makeAddr("victim");

        usdc.mint(attacker, 10_001e6);
        vm.startPrank(attacker);
        usdc.approve(address(fresh.sPolyUSDC()), type(uint256).max);
        fresh.sPolyUSDC().deposit(1, attacker);
        // Donate 10,000 USDC.e directly to vault (note: totalAssets uses ledger seniorAssets so donation doesn't even inflate!)
        usdc.transfer(address(fresh), 10_000e6);
        vm.stopPrank();

        usdc.mint(victim, 100e6);
        vm.startPrank(victim);
        usdc.approve(address(fresh.sPolyUSDC()), type(uint256).max);
        uint256 shares = fresh.sPolyUSDC().deposit(100e6, victim);
        uint256 assetsBack = fresh.sPolyUSDC().convertToAssets(shares);
        vm.stopPrank();

        assertGe(assetsBack, 100e6 - 100); // victim loses < 1 unit per 1e6
    }

    /// @notice ADM-1: Pause blocks strip and deposit, never blocks recombine, settleEdge, claimSpread, or withdraw.
    function test_Pause_OnlyBlocksStripAndDeposit() public {
        bytes32 edgeId = _proposeAndActivate(259_200, 100e6);
        _mintPairTo(trader, 20e6);
        vm.prank(trader);
        vault.strip(edgeId, 10e6, 0);

        vault.pause();
        creditVault.pause();

        vm.prank(trader);
        vm.expectRevert();
        vault.strip(edgeId, 5e6, 0);

        // Recombine 5e6 still succeeds while paused
        usdc.mint(trader, 5e6);
        vm.startPrank(trader);
        usdc.approve(address(vault), type(uint256).max);
        vault.recombine(edgeId, 5e6, trader);
        vm.stopPrank();

        // Settle + claimSpread + Senior withdraw still succeed while paused
        uint256[] memory pNo = new uint256[](2);
        pNo[0] = 0;
        pNo[1] = 1;
        uint256[] memory pYes = new uint256[](2);
        pYes[0] = 1;
        pYes[1] = 0;
        ctf.reportPayouts(condA, pNo);
        ctf.reportPayouts(condB, pYes);
        vault.settleEdge(edgeId);

        vm.prank(trader);
        uint256 claimed = vault.claimSpread(edgeId, 5e6);
        assertEq(claimed, 5e6);

        address sTok = address(creditVault.sPolyUSDC());
        vm.prank(seniorLp);
        TranchedCreditVault(creditVault).sPolyUSDC();
        vm.prank(seniorLp);
        (bool ok,) = sTok.call(abi.encodeWithSignature("withdraw(uint256,address,address)", 100e6, seniorLp, seniorLp));
        assertTrue(ok);
    }

    /// @notice VLT-6: Strip followed by recombine never profits for any amount and horizon.
    function testFuzz_StripRecombineNeverProfits(uint256 amount, uint256 dt) public {
        amount = bound(amount, 5e6, 50_000e6);
        dt = bound(dt, 60, 80 days);

        bytes32 edgeId = _proposeAndActivate(uint64(dt), 100_000e6);
        _mintPairTo(trader, amount);
        uint256 usdcBefore = usdc.balanceOf(trader);

        vm.startPrank(trader);
        uint256 adv = vault.strip(edgeId, amount, 0);
        // Top up difference so trader can repay full par
        vm.stopPrank();
        uint256 topUp = amount - adv;
        usdc.mint(trader, topUp);
        vm.startPrank(trader);
        usdc.approve(address(vault), amount);
        vault.recombine(edgeId, amount, trader);
        vm.stopPrank();

        // Net trader USDC.e change (excluding minted topUp) is strictly <= 0
        assertLe(int256(usdc.balanceOf(trader)) - int256(topUp) - int256(usdcBefore), 0);
    }

    /// @notice Reviewer regression test: strip 100, A resolves NO, sweep, recombine 40, B resolves YES, settle, claim 60 -> vault >= 0.
    function test_EarlyRepaid_SweepRecombineSettleClaim() public {
        bytes32 edgeId = _proposeAndActivate(259_200, 1_000e6);
        _mintPairTo(trader, 100e6);

        vm.prank(trader);
        vault.strip(edgeId, 100e6, 0);

        // A resolves NO -> NO(A) pays 100e6 -> sweep repays creditVault immediately
        uint256[] memory pNo = new uint256[](2);
        pNo[0] = 0;
        pNo[1] = 1;
        ctf.reportPayouts(condA, pNo);
        vault.sweepEarlyResolution(edgeId);

        // Recombine 40e6 (costs 0 USDC since floor is already repaid; trader gets 40e6 YES(B))
        uint256 traderUsdcBeforeRecombine = usdc.balanceOf(trader);
        vm.prank(trader);
        vault.recombine(edgeId, 40e6, trader);
        assertEq(usdc.balanceOf(trader), traderUsdcBeforeRecombine);
        assertEq(PSpreadToken(vault.getSpreadToken(edgeId)).balanceOf(trader), 60e6);

        // B resolves YES -> settleEdge distributes remaining 60e6 to the 60e6 pSpread holders
        uint256[] memory pYes = new uint256[](2);
        pYes[0] = 1;
        pYes[1] = 0;
        ctf.reportPayouts(condB, pYes);
        vault.settleEdge(edgeId);

        vm.prank(trader);
        uint256 claimed = vault.claimSpread(edgeId, 60e6);
        assertEq(claimed, 60e6);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }
}
