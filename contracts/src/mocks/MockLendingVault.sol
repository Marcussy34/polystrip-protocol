// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title MockLendingVault
/// @notice Model of price-based prediction-market lending (50% initial LTV, 77% liquidation threshold)
///         used strictly in Beat 3 counterfactual stress tests to contrast against PolyStrip's zero-liquidation pSpread.
contract MockLendingVault {
    struct Loan {
        uint256 collateralShares; // 6-dec
        uint256 debtUsdc; // 6-dec
        bool liquidated;
    }

    error HealthyPosition();
    error AlreadyLiquidated();
    error LtvTooHigh();

    uint256 public constant MAX_INITIAL_LTV_BPS = 5_000; // 50% (2x leverage)
    uint256 public constant LIQUIDATION_LTV_BPS = 7_700; // 77%

    uint256 public markPriceUsdc; // 6-dec price per share (e.g. 1_150_000 = $1.15)
    mapping(address => Loan) public loans;

    event LoanOpened(address indexed borrower, uint256 shares, uint256 debtUsdc);
    event PriceUpdated(uint256 oldPrice, uint256 newPrice);
    event Liquidated(address indexed borrower, uint256 ltvBps, uint256 markPriceUsdc);

    constructor(uint256 initialPriceUsdc_) {
        markPriceUsdc = initialPriceUsdc_;
    }

    function openLoan(uint256 shares, uint256 debtUsdc) external {
        uint256 collValue = (shares * markPriceUsdc) / 1e6;
        if (debtUsdc * 10_000 > collValue * MAX_INITIAL_LTV_BPS) revert LtvTooHigh();
        loans[msg.sender] = Loan({collateralShares: shares, debtUsdc: debtUsdc, liquidated: false});
        emit LoanOpened(msg.sender, shares, debtUsdc);
    }

    function setMockPrice(uint256 newPriceUsdc) external {
        uint256 old = markPriceUsdc;
        markPriceUsdc = newPriceUsdc;
        emit PriceUpdated(old, newPriceUsdc);
    }

    function currentLtvBps(address borrower) public view returns (uint256) {
        Loan memory l = loans[borrower];
        if (l.collateralShares == 0 || l.liquidated) return 0;
        uint256 collValue = (l.collateralShares * markPriceUsdc) / 1e6;
        if (collValue == 0) return type(uint256).max;
        return (l.debtUsdc * 10_000) / collValue;
    }

    function liquidate(address borrower) external {
        Loan storage l = loans[borrower];
        if (l.liquidated) revert AlreadyLiquidated();
        uint256 ltv = currentLtvBps(borrower);
        if (ltv < LIQUIDATION_LTV_BPS) revert HealthyPosition();

        l.liquidated = true;
        l.collateralShares = 0;
        l.debtUsdc = 0;
        emit Liquidated(borrower, ltv, markPriceUsdc);
    }
}
