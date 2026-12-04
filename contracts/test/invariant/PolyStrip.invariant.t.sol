// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {MockUSDC, MockCTF} from "../unit/PolyStripCore.t.sol";
import {LegacyCtfAdapter} from "../../src/adapters/LegacyCtfAdapter.sol";
import {FastChallengeArbitrator} from "../../src/arbitrators/FastChallengeArbitrator.sol";
import {ImplicationRegistry} from "../../src/ImplicationRegistry.sol";
import {TranchedCreditVault} from "../../src/TranchedCreditVault.sol";
import {PolyStripVault} from "../../src/PolyStripVault.sol";
import {PSpreadToken} from "../../src/tokens/PSpreadToken.sol";

interface TrancheTokenView {
    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256);
}

contract PolyStripHandler is Test {
    MockUSDC public usdc;
    MockCTF public ctf;
    LegacyCtfAdapter public adapter;
    TranchedCreditVault public creditVault;
    ImplicationRegistry public registry;
    PolyStripVault public vault;

    bytes32 public condA;
    bytes32 public condB;
    bytes32 public edgeId;
    address public trader;
    address public seniorLp;
    address public juniorLp;

    uint256 public initialSeniorSharePrice;
    bool public legAResolved;
    bool public legBResolved;
    bool public settled;

    // Ghost counters proving handler actions actually succeed
    uint256 public ghost_strips;
    uint256 public ghost_recombines;
    uint256 public ghost_sweeps;
    uint256 public ghost_claims;
    uint256 public ghost_juniorDeposits;
    uint256 public ghost_juniorWithdraws;

    constructor(
        MockUSDC usdc_,
        MockCTF ctf_,
        LegacyCtfAdapter adapter_,
        TranchedCreditVault creditVault_,
        ImplicationRegistry registry_,
        PolyStripVault vault_,
        bytes32 condA_,
        bytes32 condB_,
        bytes32 edgeId_,
        address trader_,
        address seniorLp_,
        address juniorLp_
    ) {
        usdc = usdc_;
        ctf = ctf_;
        adapter = adapter_;
        creditVault = creditVault_;
        registry = registry_;
        vault = vault_;
        condA = condA_;
        condB = condB_;
        edgeId = edgeId_;
        trader = trader_;
        seniorLp = seniorLp_;
        juniorLp = juniorLp_;
        initialSeniorSharePrice = creditVault.sPolyUSDC().convertToAssets(1e12);
    }

    function strip(uint256 rawAmt) external {
        if (settled || legAResolved || legBResolved) return;
        uint256 amt = bound(rawAmt, 5e6, 15e6);
        usdc.mint(trader, amt * 2);
        vm.startPrank(trader);
        usdc.approve(address(ctf), type(uint256).max);
        uint256[] memory sets = new uint256[](2);
        sets[0] = 1;
        sets[1] = 2;
        ctf.splitPosition(address(usdc), bytes32(0), condA, sets, amt);
        ctf.splitPosition(address(usdc), bytes32(0), condB, sets, amt);
        ctf.setApprovalForAll(address(vault), true);
        try vault.strip(edgeId, amt, 0) {
            ghost_strips++;
        } catch {}
        vm.stopPrank();
    }

    function recombine(uint256 rawAmt) external {
        if (settled) return;
        address stTok = vault.getSpreadToken(edgeId);
        if (stTok == address(0)) return;
        uint256 bal = PSpreadToken(stTok).balanceOf(trader);
        if (bal == 0) return;
        uint256 amt = bound(rawAmt, 1, bal);
        usdc.mint(trader, amt);
        vm.startPrank(trader);
        usdc.approve(address(vault), amt);
        try vault.recombine(edgeId, amt, trader) {
            ghost_recombines++;
        } catch {}
        vm.stopPrank();
    }

    function depositSenior(uint256 rawAmt) external {
        uint256 amt = bound(rawAmt, 1e6, 50e6);
        usdc.mint(seniorLp, amt);
        vm.startPrank(seniorLp);
        usdc.approve(address(creditVault.sPolyUSDC()), amt);
        try creditVault.sPolyUSDC().deposit(amt, seniorLp) {} catch {}
        vm.stopPrank();
    }

    function withdrawSenior(uint256 rawAmt) external {
        address sTok = address(creditVault.sPolyUSDC());
        uint256 maxW = creditVault.sPolyUSDC().maxWithdraw(seniorLp);
        if (maxW == 0) return;
        uint256 amt = bound(rawAmt, 1, maxW);
        vm.prank(seniorLp);
        try TrancheTokenView(sTok).withdraw(amt, seniorLp, seniorLp) {} catch {}
    }

    function depositJunior(uint256 rawAmt) external {
        uint256 amt = bound(rawAmt, 1e6, 30e6);
        usdc.mint(juniorLp, amt);
        vm.startPrank(juniorLp);
        usdc.approve(address(creditVault.jPolyUSDC()), amt);
        try creditVault.jPolyUSDC().deposit(amt, juniorLp) {
            ghost_juniorDeposits++;
        } catch {}
        vm.stopPrank();
    }

    function withdrawJunior(uint256 rawAmt) external {
        address jTok = address(creditVault.jPolyUSDC());
        uint256 maxW = creditVault.jPolyUSDC().maxWithdraw(juniorLp);
        if (maxW == 0) return;
        uint256 amt = bound(rawAmt, 1, maxW);
        vm.prank(juniorLp);
        try TrancheTokenView(jTok).withdraw(amt, juniorLp, juniorLp) {
            ghost_juniorWithdraws++;
        } catch {}
    }

    function resolveOneLegAndSweep(bool resolveA, uint8 mode) external {
        if (settled) return;
        (, uint256 outstandingPar,,,,,,,) = vault.edgeStates(edgeId);
        if (outstandingPar == 0) return;

        uint256[] memory p = new uint256[](2);
        if (resolveA && !legAResolved) {
            // A = NO (full early floor repay) or 50/50 (partial sweptUsdc held in vault)
            if (mode % 2 == 0) { p[0] = 0; p[1] = 1; } else { p[0] = 1; p[1] = 1; }
            ctf.reportPayouts(condA, p);
            legAResolved = true;
            try vault.sweepEarlyResolution(edgeId) {
                ghost_sweeps++;
            } catch {}
        } else if (!resolveA && !legBResolved) {
            // B = YES (full early floor repay) or 50/50 (partial sweptUsdc held in vault)
            if (mode % 2 == 0) { p[0] = 1; p[1] = 0; } else { p[0] = 1; p[1] = 1; }
            ctf.reportPayouts(condB, p);
            legBResolved = true;
            try vault.sweepEarlyResolution(edgeId) {
                ghost_sweeps++;
            } catch {}
        }
    }

    function settle(uint8 outcomeSeed) external {
        if (settled) return;
        uint256[] memory pA = new uint256[](2);
        uint256[] memory pB = new uint256[](2);
        uint8 m = outcomeSeed % 4;
        if (m == 0) { pA[0] = 0; pA[1] = 1; pB[0] = 1; pB[1] = 0; } // (0, 1)
        else if (m == 1) { pA[0] = 0; pA[1] = 1; pB[0] = 0; pB[1] = 1; } // (0, 0)
        else if (m == 2) { pA[0] = 1; pA[1] = 0; pB[0] = 1; pB[1] = 0; } // (1, 1)
        else { pA[0] = 1; pA[1] = 0; pB[0] = 1; pB[1] = 1; } // (1, 0.5)

        if (!legAResolved) {
            ctf.reportPayouts(condA, pA);
            legAResolved = true;
        }
        if (!legBResolved) {
            ctf.reportPayouts(condB, pB);
            legBResolved = true;
        }
        try vault.settleEdge(edgeId) {
            settled = true;
        } catch {}
    }

    function claimSpread(uint256 rawAmt) external {
        if (!settled) return;
        address stTok = vault.getSpreadToken(edgeId);
        if (stTok == address(0)) return;
        uint256 bal = PSpreadToken(stTok).balanceOf(trader);
        if (bal == 0) return;
        uint256 amt = bound(rawAmt, 1, bal);
        vm.prank(trader);
        try vault.claimSpread(edgeId, amt) {
            ghost_claims++;
        } catch {}
    }
}

/// @title PolyStripInvariantTest
/// @notice Core invariant suite checking INV-1, INV-4, INV-5, and vault cash solvency across all lifecycle transitions.
contract PolyStripInvariantTest is StdInvariant, Test {
    MockUSDC internal usdc;
    MockCTF internal ctf;
    LegacyCtfAdapter internal adapter;
    FastChallengeArbitrator internal arb;
    TranchedCreditVault internal creditVault;
    ImplicationRegistry internal registry;
    PolyStripVault internal vault;
    PolyStripHandler internal handler;

    uint256 internal quoteSignerPk = uint256(keccak256("inv-quote"));
    bytes32 internal condA = keccak256("INV_A");
    bytes32 internal condB = keccak256("INV_B");
    bytes32 internal edgeId;

    function setUp() public {
        vm.warp(1_700_000_000);
        address quoteSigner = vm.addr(quoteSignerPk);
        address proposer = makeAddr("proposer");
        address seniorLp = makeAddr("seniorLp");
        address juniorLp = makeAddr("juniorLp");
        address trader = makeAddr("trader");

        usdc = new MockUSDC();
        ctf = new MockCTF(usdc);
        ctf.prepareCondition(condA, 2);
        ctf.prepareCondition(condB, 2);

        adapter = new LegacyCtfAdapter(address(ctf), address(usdc));
        arb = new FastChallengeArbitrator(5e6, makeAddr("ruling"));
        creditVault = new TranchedCreditVault(address(usdc), 10_000e6, 1_000, 8_500);
        registry = new ImplicationRegistry(
            address(usdc), address(adapter), address(arb), address(creditVault), quoteSigner, 300, 90 days, 20_000
        );
        vault = new PolyStripVault(
            address(usdc), address(ctf), address(adapter), address(registry), address(creditVault), 1e17, 25, 5e6
        );
        adapter.setVault(address(vault));
        arb.setRegistry(address(registry));
        registry.setVault(address(vault));
        creditVault.setPolyStripVault(address(vault));

        usdc.mint(seniorLp, 350e6);
        usdc.mint(juniorLp, 150e6);
        vm.startPrank(seniorLp);
        usdc.approve(address(creditVault.sPolyUSDC()), type(uint256).max);
        creditVault.sPolyUSDC().deposit(350e6, seniorLp);
        vm.stopPrank();
        vm.startPrank(juniorLp);
        usdc.approve(address(creditVault.jPolyUSDC()), type(uint256).max);
        creditVault.jPolyUSDC().deposit(150e6, juniorLp);
        vm.stopPrank();

        usdc.mint(proposer, 5e6);
        vm.startPrank(proposer);
        usdc.approve(address(registry), type(uint256).max);
        uint64 endT = uint64(block.timestamp) + 3 days;
        edgeId = registry.proposeEdge(condA, condB, endT, endT, 2 days, keccak256("ev"));
        vm.stopPrank();

        uint64 newTs = uint64(block.timestamp) + 301;
        vm.warp(newTs);
        ImplicationRegistry.ClobQuote memory q = ImplicationRegistry.ClobQuote({
            edgeId: edgeId, askYesB: 0.60e6, askNoA: 0.55e6, observedAt: newTs
        });
        bytes32 structHash =
            keccak256(abi.encode(registry.CLOB_QUOTE_TYPEHASH(), q.edgeId, q.askYesB, q.askNoA, q.observedAt));
        bytes32 domainSep = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("PolyStripRegistry"),
                keccak256("1"),
                block.chainid,
                address(registry)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(quoteSignerPk, keccak256(abi.encodePacked("\x19\x01", domainSep, structHash)));
        vm.prank(proposer);
        registry.activateEdge(edgeId, 100e6, q, abi.encodePacked(r, s, v));

        handler = new PolyStripHandler(
            usdc, ctf, adapter, creditVault, registry, vault, condA, condB, edgeId, trader, seniorLp, juniorLp
        );
        targetContract(address(handler));
    }

    /// @notice INV-1: pSpread.totalSupply() == edge.outstandingPar (before settlement claims).
    function invariant_INV1_SpreadSupplyMatchesOutstandingPar() public view {
        address stTok = vault.getSpreadToken(edgeId);
        if (stTok == address(0) || handler.settled()) return;
        (, uint256 outstandingPar,,,,,,,) = vault.edgeStates(edgeId);
        assertEq(PSpreadToken(stTok).totalSupply(), outstandingPar);
    }

    /// @notice INV-4: TranchedCreditVault books balance exactly.
    function invariant_INV4_CreditVaultBooksBalance() public view {
        uint256 lhs = usdc.balanceOf(address(creditVault)) + creditVault.totalOutstandingAdvance();
        uint256 rhs = creditVault.seniorAssets() + creditVault.juniorAssets() + creditVault.totalProposerFeesOwed();
        assertEq(lhs, rhs);
    }

    /// @notice INV-5: While juniorAssets > 0, sPolyUSDC share price never falls.
    function invariant_INV5_SeniorSharePriceNeverFallsWhileJuniorPositive() public view {
        if (creditVault.juniorAssets() > 0) {
            assertGe(creditVault.sPolyUSDC().convertToAssets(1e12), handler.initialSeniorSharePrice());
        }
    }

    /// @notice Solvency: PolyStripVault always holds >= unclaimedSpreadPayouts + sweptUsdc.
    function invariant_VaultCashSolvency() public view {
        (,,, uint256 sweptUsdc,,,,,) = vault.edgeStates(edgeId);
        assertGe(usdc.balanceOf(address(vault)), vault.unclaimedSpreadPayouts() + sweptUsdc);
    }

    /// @notice Smoke test proving handler actions (strip, recombine, sweep, settle, claim, junior LP) actually succeed.
    function test_HandlerGhostCountersSucceed() public {
        handler.strip(10e6);
        handler.recombine(3e6);
        handler.depositJunior(10e6);
        handler.withdrawJunior(5e6);
        handler.resolveOneLegAndSweep(true, 0);
        handler.settle(0);
        handler.claimSpread(7e6);

        assertGt(handler.ghost_strips(), 0);
        assertGt(handler.ghost_recombines(), 0);
        assertGt(handler.ghost_sweeps(), 0);
        assertGt(handler.ghost_claims(), 0);
        assertGt(handler.ghost_juniorDeposits(), 0);
        assertGt(handler.ghost_juniorWithdraws(), 0);
    }
}
