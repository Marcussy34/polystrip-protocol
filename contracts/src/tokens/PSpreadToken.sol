// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/// @title PSpreadToken
/// @notice 6-decimal ERC-20 junior range-upside claim minted per active PolyStrip edge.
///         Extends ERC20Permit so EOAs can sign gasless IntentUnwind exits without permanent router pre-approval.
contract PSpreadToken is ERC20, ERC20Permit {
    error OnlyVault();

    address public immutable vault;
    bytes32 public immutable edgeId;

    modifier onlyVault() {
        if (msg.sender != vault) revert OnlyVault();
        _;
    }

    constructor(string memory name_, string memory symbol_, address vault_, bytes32 edgeId_)
        ERC20(name_, symbol_)
        ERC20Permit(name_)
    {
        vault = vault_;
        edgeId = edgeId_;
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external onlyVault {
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external onlyVault {
        _burn(from, amount);
    }
}
