// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title MerkleProofLib
 * @notice Minimal, gas-efficient sorted-pair Keccak256 Merkle proof verification for
 *         privacy-preserving eligibility rosters (up to millions of recipients, zero PII onchain).
 */
library MerkleProofLib {
    function verify(
        bytes32[] memory proof,
        bytes32 root,
        bytes32 leaf
    ) internal pure returns (bool) {
        bytes32 computedHash = leaf;
        uint256 len = proof.length;
        for (uint256 i = 0; i < len; ) {
            bytes32 sibling = proof[i];
            if (computedHash <= sibling) {
                computedHash = keccak256(abi.encodePacked(computedHash, sibling));
            } else {
                computedHash = keccak256(abi.encodePacked(sibling, computedHash));
            }
            unchecked {
                ++i;
            }
        }
        return computedHash == root;
    }
}
