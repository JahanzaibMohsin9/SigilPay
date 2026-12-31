// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title XLayerPQ
 * @notice Native Solidity wrapper for X Layer Mainnet (Chain ID 196) NIST Post-Quantum
 *         signature verification precompiles (FIPS 204 ML-DSA-65 & FIPS 205 SLH-DSA-SHA2-128s).
 *
 * Precompile specifications (matching okx/xlayer-sdk byte-for-byte):
 *  - ML-DSA-65:       0x786c617965720000000000000000000000000100
 *                     Input:  pk(1952) || sig(3309) || msg (32-byte digest => 5,293 bytes, ~9,006 gas)
 *  - SLH-DSA-SHA2-128s: 0x786c617965720000000000000000000000000101
 *                     Input:  pk(32) || msg(32) || sig(7856) (7,920 bytes, 30,000 flat gas)
 *  - Return value:    32-byte big-endian word: 1 = valid, 0 = invalid
 */
library XLayerPQ {
    address internal constant ML_DSA_65_PRECOMPILE = 0x786C617965720000000000000000000000000100;
    address internal constant SLH_DSA_128S_PRECOMPILE = 0x786C617965720000000000000000000000000101;

    uint256 internal constant ML_DSA_65_PK_LEN = 1952;
    uint256 internal constant ML_DSA_65_SIG_LEN = 3309;

    uint256 internal constant SLH_DSA_PK_LEN = 32;
    uint256 internal constant SLH_DSA_SIG_LEN = 7856;

    /// @notice Verifies an ML-DSA-65 (FIPS 204) signature over a 32-byte digest via X Layer precompile.
    function verifyMLDSA65(
        bytes memory publicKey,
        bytes memory signature,
        bytes32 digest
    ) internal view returns (bool) {
        if (publicKey.length != ML_DSA_65_PK_LEN || signature.length != ML_DSA_65_SIG_LEN) {
            return false;
        }
        bytes memory payload = abi.encodePacked(publicKey, signature, digest);
        (bool ok, bytes memory ret) = ML_DSA_65_PRECOMPILE.staticcall(payload);
        if (!ok || ret.length != 32) {
            return false;
        }
        return abi.decode(ret, (uint256)) == 1;
    }

    /// @notice Verifies an SLH-DSA-SHA2-128s (FIPS 205) stateless hash-based signature over a 32-byte digest.
    function verifySLHDSA128s(
        bytes memory publicKey,
        bytes32 digest,
        bytes memory signature
    ) internal view returns (bool) {
        if (publicKey.length != SLH_DSA_PK_LEN || signature.length != SLH_DSA_SIG_LEN) {
            return false;
        }
        bytes memory payload = abi.encodePacked(publicKey, digest, signature);
        (bool ok, bytes memory ret) = SLH_DSA_128S_PRECOMPILE.staticcall(payload);
        if (!ok || ret.length != 32) {
            return false;
        }
        return abi.decode(ret, (uint256)) == 1;
    }

    /// @notice Computes the canonical 32-byte fingerprint stored onchain in place of full PQ keys.
    function keyFingerprint(bytes memory publicKey) internal pure returns (bytes32) {
        return keccak256(publicKey);
    }
}
