// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {XLayerPQ} from "./libraries/XLayerPQ.sol";

interface IERC5192 {
    event Locked(uint256 tokenId);
    event Unlocked(uint256 tokenId);
    function locked(uint256 tokenId) external view returns (bool);
}

/**
 * @title SigilPassSBT
 * @notice ERC-721 + ERC-5192 Soulbound Token (SBT) binding an X Layer address to its
 *         verified FIPS 204 ML-DSA-65 post-quantum public key fingerprint.
 *
 *  - Zero external IPFS/server dependency: renders a crisp obsidian & electric-lime
 *    on-chain SVG card directly from contract state.
 *  - Mintable either automatically by SigilVault upon a user's first PQ voucher claim,
 *    or directly via `mintWithProof` (gasless or self-submitted) after proving live
 *    ML-DSA-65 key control against X Layer's precompile `0x786c61796572...0100`.
 */
contract SigilPassSBT is IERC5192 {
    enum Tier {
        CITIZEN,
        MERCHANT,
        GUARDIAN
    }

    struct PassData {
        bytes32 mlDsaKeyHash;
        uint64 mintedAt;
        uint32 verifiedTxCount;
        Tier tier;
    }

    string public constant name = "SigilPass Post-Quantum Identity";
    string public constant symbol = "SIGILPASS";

    address public immutable deployer;
    address public vault;
    uint256 public totalSupply;

    mapping(uint256 => address) private _ownerOf;
    mapping(address => uint256) public tokenOfOwner;
    mapping(bytes32 => uint256) public tokenOfKeyHash;
    mapping(uint256 => PassData) public passData;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event VaultLinked(address indexed vault);
    event PassMinted(uint256 indexed tokenId, address indexed owner, bytes32 indexed mlDsaKeyHash, Tier tier);
    event PassActivityRecorded(uint256 indexed tokenId, uint32 newTxCount);
    event PassTierUpgraded(uint256 indexed tokenId, Tier newTier);

    error SoulboundTransferBlocked();
    error AlreadyHasPass();
    error KeyAlreadyBound();
    error InvalidMLDSAProof();
    error Unauthorized();
    error TokenDoesNotExist();
    error VaultAlreadySet();
    error ZeroAddress();

    constructor() {
        deployer = msg.sender;
    }

    modifier onlyVault() {
        if (msg.sender != vault) revert Unauthorized();
        _;
    }

    function setVault(address _vault) external {
        if (msg.sender != deployer) revert Unauthorized();
        if (vault != address(0)) revert VaultAlreadySet();
        if (_vault == address(0)) revert ZeroAddress();
        vault = _vault;
        emit VaultLinked(_vault);
    }

    // ---- ERC-165 / ERC-721 / ERC-5192 Views ----

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return
            interfaceId == 0x01ffc9a7 || // ERC-165
            interfaceId == 0x80ac58cd || // ERC-721
            interfaceId == 0x5b5e139f || // ERC-721Metadata
            interfaceId == 0xb45a3c0e;   // ERC-5192
    }

    function balanceOf(address owner) external view returns (uint256) {
        if (owner == address(0)) revert ZeroAddress();
        return tokenOfOwner[owner] == 0 ? 0 : 1;
    }

    function ownerOf(uint256 tokenId) public view returns (address) {
        address owner = _ownerOf[tokenId];
        if (owner == address(0)) revert TokenDoesNotExist();
        return owner;
    }

    function locked(uint256 tokenId) external view override returns (bool) {
        if (_ownerOf[tokenId] == address(0)) revert TokenDoesNotExist();
        return true;
    }

    function hasPass(address account) external view returns (bool) {
        return tokenOfOwner[account] != 0;
    }

    // ---- Soulbound Enforcement ----

    function approve(address, uint256) external pure {
        revert SoulboundTransferBlocked();
    }

    function setApprovalForAll(address, bool) external pure {
        revert SoulboundTransferBlocked();
    }

    function getApproved(uint256) external pure returns (address) {
        return address(0);
    }

    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    function transferFrom(address, address, uint256) external pure {
        revert SoulboundTransferBlocked();
    }

    function safeTransferFrom(address, address, uint256) external pure {
        revert SoulboundTransferBlocked();
    }

    function safeTransferFrom(address, address, uint256, bytes calldata) external pure {
        revert SoulboundTransferBlocked();
    }

    // ---- Minting & Activity Tracking ----

    function mintDigest(address recipient, bytes32 mlDsaKeyHash) public view returns (bytes32) {
        return keccak256(abi.encodePacked("SIGILPASS_MINT_V1", block.chainid, address(this), recipient, mlDsaKeyHash));
    }

    /// @notice Direct permissionless mint by proving live control of an ML-DSA-65 key on X Layer.
    function mintWithProof(
        address recipient,
        bytes calldata mlDsaPubKey,
        bytes calldata mlDsaSig
    ) external returns (uint256 tokenId) {
        if (recipient == address(0)) revert ZeroAddress();
        bytes32 keyHash = XLayerPQ.keyFingerprint(mlDsaPubKey);
        bytes32 digest = mintDigest(recipient, keyHash);
        if (!XLayerPQ.verifyMLDSA65(mlDsaPubKey, mlDsaSig, digest)) {
            revert InvalidMLDSAProof();
        }
        return _mint(recipient, keyHash, Tier.CITIZEN);
    }

    /// @notice Vault-triggered mint on first PQ voucher claim or merchant verification.
    function mintFromVault(
        address recipient,
        bytes32 mlDsaKeyHash,
        Tier tier
    ) external onlyVault returns (uint256 tokenId) {
        uint256 existing = tokenOfOwner[recipient];
        if (existing != 0) {
            if (uint8(tier) > uint8(passData[existing].tier)) {
                passData[existing].tier = tier;
                emit PassTierUpgraded(existing, tier);
            }
            return existing;
        }
        if (tokenOfKeyHash[mlDsaKeyHash] != 0) {
            return tokenOfKeyHash[mlDsaKeyHash];
        }
        return _mint(recipient, mlDsaKeyHash, tier);
    }

    /// @notice Increments the user's verified PQ transaction count on their SBT.
    function recordVerifiedTx(bytes32 mlDsaKeyHash) external onlyVault {
        uint256 tokenId = tokenOfKeyHash[mlDsaKeyHash];
        if (tokenId == 0) return;
        uint32 nextCount = passData[tokenId].verifiedTxCount + 1;
        passData[tokenId].verifiedTxCount = nextCount;
        emit PassActivityRecorded(tokenId, nextCount);
    }

    function _mint(address recipient, bytes32 keyHash, Tier tier) internal returns (uint256 tokenId) {
        if (tokenOfOwner[recipient] != 0) revert AlreadyHasPass();
        if (tokenOfKeyHash[keyHash] != 0) revert KeyAlreadyBound();

        tokenId = ++totalSupply;
        _ownerOf[tokenId] = recipient;
        tokenOfOwner[recipient] = tokenId;
        tokenOfKeyHash[keyHash] = tokenId;
        passData[tokenId] = PassData({
            mlDsaKeyHash: keyHash,
            mintedAt: uint64(block.timestamp),
            verifiedTxCount: 1,
            tier: tier
        });

        emit Transfer(address(0), recipient, tokenId);
        emit Locked(tokenId);
        emit PassMinted(tokenId, recipient, keyHash, tier);
    }

    // ---- Fully On-Chain SVG Metadata ----

    function tokenURI(uint256 tokenId) external view returns (string memory) {
        address owner = ownerOf(tokenId);
        PassData memory p = passData[tokenId];
        string memory tierLabel = p.tier == Tier.GUARDIAN
            ? "DUAL-PQ GUARDIAN"
            : (p.tier == Tier.MERCHANT ? "VERIFIED MERCHANT" : "PQ CITIZEN");

        string memory keyShort = _shortHex(p.mlDsaKeyHash);
        string memory addrShort = _shortAddr(owner);

        string memory svg = string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 260">',
            '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">',
            '<stop offset="0%" stop-color="#B6FF3B"/><stop offset="100%" stop-color="#00E5A0"/>',
            '</linearGradient></defs>',
            '<rect width="420" height="260" rx="18" fill="#0A0D10" stroke="url(#g)" stroke-width="2"/>',
            '<text x="26" y="42" fill="#B6FF3B" font-family="monospace" font-size="18" font-weight="700">SIGILPASS // X LAYER PQ</text>',
            '<rect x="26" y="56" width="160" height="22" rx="6" fill="#131B20" stroke="#00E5A0" stroke-width="1"/>',
            '<text x="36" y="71" fill="#00E5A0" font-family="monospace" font-size="11">', tierLabel, '</text>',
            '<text x="26" y="122" fill="#7D8C96" font-family="monospace" font-size="10">ML-DSA-65 KEY FINGERPRINT</text>',
            '<text x="26" y="140" fill="#F2F7F5" font-family="monospace" font-size="13">', keyShort, '</text>',
            '<text x="26" y="176" fill="#7D8C96" font-family="monospace" font-size="10">BOUND X LAYER ADDRESS</text>',
            '<text x="26" y="194" fill="#F2F7F5" font-family="monospace" font-size="13">', addrShort, '</text>',
            '<text x="26" y="232" fill="#B6FF3B" font-family="monospace" font-size="11">VERIFIED PQ TXS: ', _toString(p.verifiedTxCount), '</text>',
            '<text x="290" y="232" fill="#7D8C96" font-family="monospace" font-size="11">ERC-5192 #', _toString(tokenId), '</text>',
            '</svg>'
        );

        string memory json = string.concat(
            '{"name":"SigilPass #', _toString(tokenId), ' (', tierLabel, ')",',
            '"description":"Soulbound Post-Quantum Identity bound to a verified FIPS 204 ML-DSA-65 key on X Layer Mainnet.",',
            '"attributes":[{"trait_type":"Tier","value":"', tierLabel, '"},',
            '{"trait_type":"Scheme","value":"ML-DSA-65 (FIPS 204)"},',
            '{"trait_type":"Verified PQ Txs","value":', _toString(p.verifiedTxCount), '}],',
            '"image":"data:image/svg+xml;base64,', _base64(bytes(svg)), '"}'
        );

        return string.concat("data:application/json;base64,", _base64(bytes(json)));
    }

    function _shortHex(bytes32 value) internal pure returns (string memory) {
        bytes memory alphabet = "0123456789abcdef";
        bytes memory str = new bytes(19);
        str[0] = "0";
        str[1] = "x";
        for (uint256 i = 0; i < 4; i++) {
            str[2 + i * 2] = alphabet[uint8(value[i] >> 4)];
            str[3 + i * 2] = alphabet[uint8(value[i] & 0x0f)];
        }
        str[10] = ".";
        str[11] = ".";
        str[12] = ".";
        for (uint256 i = 0; i < 3; i++) {
            str[13 + i * 2] = alphabet[uint8(value[29 + i] >> 4)];
            str[14 + i * 2] = alphabet[uint8(value[29 + i] & 0x0f)];
        }
        return string(str);
    }

    function _shortAddr(address account) internal pure returns (string memory) {
        bytes20 b = bytes20(account);
        bytes memory alphabet = "0123456789abcdef";
        bytes memory str = new bytes(15);
        str[0] = "0";
        str[1] = "x";
        for (uint256 i = 0; i < 3; i++) {
            str[2 + i * 2] = alphabet[uint8(b[i] >> 4)];
            str[3 + i * 2] = alphabet[uint8(b[i] & 0x0f)];
        }
        str[8] = ".";
        str[9] = ".";
        str[10] = ".";
        for (uint256 i = 0; i < 2; i++) {
            str[11 + i * 2] = alphabet[uint8(b[18 + i] >> 4)];
            str[12 + i * 2] = alphabet[uint8(b[18 + i] & 0x0f)];
        }
        return string(str);
    }

    function _toString(uint256 value) internal pure returns (string memory) {
        if (value == 0) return "0";
        uint256 temp = value;
        uint256 digits;
        while (temp != 0) {
            digits++;
            temp /= 10;
        }
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits -= 1;
            buffer[digits] = bytes1(uint8(48 + uint256(value % 10)));
            value /= 10;
        }
        return string(buffer);
    }

    function _base64(bytes memory data) internal pure returns (string memory) {
        bytes memory table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        uint256 len = data.length;
        if (len == 0) return "";
        uint256 encodedLen = 4 * ((len + 2) / 3);
        bytes memory result = new bytes(encodedLen);
        uint256 i = 0;
        uint256 j = 0;
        while (i < len) {
            uint256 a = uint8(data[i++]);
            uint256 b = i < len ? uint8(data[i++]) : 0;
            uint256 c = i < len ? uint8(data[i++]) : 0;
            uint256 triple = (a << 16) | (b << 8) | c;
            result[j++] = table[(triple >> 18) & 0x3F];
            result[j++] = table[(triple >> 12) & 0x3F];
            result[j++] = table[(triple >> 6) & 0x3F];
            result[j++] = table[triple & 0x3F];
        }
        uint256 mod = len % 3;
        if (mod == 1) {
            result[encodedLen - 1] = "=";
            result[encodedLen - 2] = "=";
        } else if (mod == 2) {
            result[encodedLen - 1] = "=";
        }
        return string(result);
    }
}
