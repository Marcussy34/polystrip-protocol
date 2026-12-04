// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {PolyStripVault} from "./PolyStripVault.sol";

/// @title IntentUnwindRouter
/// @notice Gasless EIP-712 UnwindIntent router for EOAs: wraps ERC-2612 permit() in try/catch (preventing
///         permit frontrunning DoS), pulls par + payout from Exit Solver, unwraps Polymarket shares atomically.
contract IntentUnwindRouter is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct UnwindIntent {
        address trader;
        bytes32 edgeId;
        uint256 spreadAmount;
        uint256 minUsdcOut;
        uint256 deadline;
        uint256 nonce;
    }

    struct PermitSig {
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    error IntentExpired();
    error NonceAlreadyUsed();
    error InvalidSigner();
    error BelowMinOut();
    error ZeroAddress();

    bytes32 public constant UNWIND_INTENT_TYPEHASH = keccak256(
        "UnwindIntent(address trader,bytes32 edgeId,uint256 spreadAmount,uint256 minUsdcOut,uint256 deadline,uint256 nonce)"
    );

    IERC20 public immutable usdc;
    PolyStripVault public immutable vault;

    // Permit2-style unordered nonce bitmap per trader
    mapping(address => mapping(uint256 => uint256)) public nonceBitmap;

    event UnwindFilled(
        address indexed trader,
        address indexed solver,
        bytes32 indexed edgeId,
        uint256 spreadAmount,
        uint256 usdcToTrader,
        uint256 nonce
    );
    event IntentCancelled(address indexed trader, uint256 nonce);

    constructor(address usdc_, address vault_) EIP712("PolyStripUnwindRouter", "1") {
        if (usdc_ == address(0) || vault_ == address(0)) revert ZeroAddress();
        usdc = IERC20(usdc_);
        vault = PolyStripVault(vault_);
    }

    function isNonceUsed(address trader, uint256 nonce) public view returns (bool) {
        uint256 wordPos = nonce >> 8;
        uint256 bit = 1 << (nonce & 0xff);
        return (nonceBitmap[trader][wordPos] & bit) != 0;
    }

    function cancelIntent(uint256 nonce) external {
        _useNonce(msg.sender, nonce);
        emit IntentCancelled(msg.sender, nonce);
    }

    /// @notice Called by an Exit Solver Agent to atomically unwind a trader's pSpread position gaslessly.
    function fillUnwind(
        UnwindIntent calldata intent,
        bytes calldata intentSig,
        PermitSig calldata permitSig,
        uint256 usdcToTrader
    ) external nonReentrant {
        if (block.timestamp > intent.deadline) revert IntentExpired();
        if (usdcToTrader < intent.minUsdcOut) revert BelowMinOut();

        bytes32 structHash = keccak256(
            abi.encode(
                UNWIND_INTENT_TYPEHASH,
                intent.trader,
                intent.edgeId,
                intent.spreadAmount,
                intent.minUsdcOut,
                intent.deadline,
                intent.nonce
            )
        );
        address recovered = ECDSA.recover(_hashTypedDataV4(structHash), intentSig);
        if (recovered != intent.trader) revert InvalidSigner();

        _useNonce(intent.trader, intent.nonce);

        address spreadToken = vault.getSpreadToken(intent.edgeId);

        // Wrap permit in try/catch so frontrunning the permit signature cannot DoS fillUnwind
        if (permitSig.deadline > 0) {
            try IERC20Permit(spreadToken).permit(
                intent.trader, address(this), intent.spreadAmount, permitSig.deadline, permitSig.v, permitSig.r, permitSig.s
            ) {} catch {}
        }

        // Pull pSpread from trader to router so vault.recombine() can burn it
        IERC20(spreadToken).safeTransferFrom(intent.trader, address(this), intent.spreadAmount);

        // Pull par (spreadAmount) + trader net payout from solver
        usdc.safeTransferFrom(msg.sender, address(this), intent.spreadAmount + usdcToTrader);
        uint256 routerBalBefore = usdc.balanceOf(address(this));
        usdc.forceApprove(address(vault), intent.spreadAmount);

        // Recombine delivers raw YES(B) + NO(A) directly to solver
        vault.recombine(intent.edgeId, intent.spreadAmount, msg.sender);
        usdc.forceApprove(address(vault), 0);

        // Refund solver any par USDC the vault did not pull (e.g. when earlyFloorRepaid == true)
        uint256 vaultPulled = routerBalBefore - usdc.balanceOf(address(this));
        if (intent.spreadAmount > vaultPulled) {
            usdc.safeTransfer(msg.sender, intent.spreadAmount - vaultPulled);
        }

        // Pay trader net USDC.e profit atomically
        if (usdcToTrader > 0) {
            usdc.safeTransfer(intent.trader, usdcToTrader);
        }

        emit UnwindFilled(intent.trader, msg.sender, intent.edgeId, intent.spreadAmount, usdcToTrader, intent.nonce);
    }

    function _useNonce(address trader, uint256 nonce) internal {
        uint256 wordPos = nonce >> 8;
        uint256 bit = 1 << (nonce & 0xff);
        uint256 word = nonceBitmap[trader][wordPos];
        if ((word & bit) != 0) revert NonceAlreadyUsed();
        nonceBitmap[trader][wordPos] = word | bit;
    }
}
