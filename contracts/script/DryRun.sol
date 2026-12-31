// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Deploys contracts and makes calls in one go. Never deployed: scripts/dry-run.mjs lends
///         this code to an address for a single `eth_call`, so nothing is sent or stored.
contract DryRun {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    receive() external payable {}

    function run(bytes[] calldata creations, Call[] calldata calls)
        external
        returns (address[] memory created, bool[] memory ok, uint256[] memory gasUsed, bytes[] memory results)
    {
        created = new address[](creations.length);
        for (uint256 i; i < creations.length; i++) {
            bytes memory code = creations[i];
            address at;
            assembly {
                at := create(0, add(code, 32), mload(code))
            }
            created[i] = at;
        }
        ok = new bool[](calls.length);
        gasUsed = new uint256[](calls.length);
        results = new bytes[](calls.length);
        for (uint256 i; i < calls.length; i++) {
            Call calldata c = calls[i];
            uint256 before = gasleft();
            (ok[i], results[i]) = c.to.call{value: c.value}(c.data);
            gasUsed[i] = before - gasleft();
        }
    }
}
