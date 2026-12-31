// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {SigilPassSBT} from "../src/SigilPassSBT.sol";

contract SigilPassHarness is SigilPassSBT {
    function card(bytes32 keyHash, address owner, Tier tier, uint32 txCount, uint256 tokenId)
        external
        pure
        returns (string memory)
    {
        string memory label = tier == Tier.GUARDIAN
            ? "Guardian"
            : (tier == Tier.MERCHANT ? "Verified merchant" : "Citizen");
        return _cardSvg(tokenId, owner, PassData(keyHash, 0, txCount, tier), label);
    }

    function base64(bytes memory data) external pure returns (string memory encoded, bytes memory after_) {
        // Fresh memory right after the input, so writes past either end would show up.
        after_ = abi.encodePacked(keccak256(data));
        encoded = _base64(data);
    }
}

/// @dev The web app previews this card with its own copy of the drawing code. Both test suites
///      draw the same 64 cards and compare them to the same hash, so if either side changes
///      alone, its test fails. The JavaScript half is in web/tests/sdk.test.mjs.
contract SigilPassCardTest is Test {
    bytes32 internal constant CARDS_HASH =
        0xb2a47a2221dd1c5be87823e618c4fee1d3f5bf7a095eff5f55e7c177b28b519b;

    function test_CardMatchesWebPreview() public {
        SigilPassHarness pass = new SigilPassHarness();
        bytes32 rolling;
        for (uint256 i = 0; i < 64; i++) {
            bytes32 keyHash = keccak256(abi.encodePacked("SIGILPASS_CARD", i));
            string memory svg = pass.card(
                keyHash, address(uint160(uint256(keyHash))), SigilPassSBT.Tier(i % 3), uint32(i * 37), i * i + 1
            );
            rolling = keccak256(abi.encodePacked(rolling, keccak256(bytes(svg))));
        }
        assertEq(rolling, CARDS_HASH);
    }

    /// @dev Marketplaces read tokenURI through eth_call, which nodes usually cap near 50M gas.
    function test_TokenURIFitsInAnEthCall() public {
        SigilPassSBT pass = new SigilPassSBT();
        pass.setVault(address(this));
        pass.mintFromVault(address(0xB001), keccak256("key"), SigilPassSBT.Tier.GUARDIAN);
        uint256 before = gasleft();
        string memory uri = pass.tokenURI(1);
        uint256 used = before - gasleft();
        emit log_named_uint("tokenURI gas", used);
        emit log_named_uint("tokenURI bytes", bytes(uri).length);
        assertLt(used, 4_000_000);
    }

    function testFuzz_Base64MatchesReference(bytes memory data) public {
        SigilPassHarness pass = new SigilPassHarness();
        (string memory encoded, bytes memory after_) = pass.base64(data);
        assertEq(encoded, vm.toBase64(data));
        assertEq(after_, abi.encodePacked(keccak256(data)));
    }
}
