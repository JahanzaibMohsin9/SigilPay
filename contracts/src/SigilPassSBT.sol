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
 *  - Zero external IPFS/server dependency: renders the SVG card, including a banknote-style
 *    rosette unique to the holder's key, directly from contract state.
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
            ? "Guardian"
            : (p.tier == Tier.MERCHANT ? "Verified merchant" : "Citizen");

        string memory svg = _cardSvg(tokenId, owner, p, tierLabel);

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

    /// @dev Mirrored character for character by `buildSigilPassSvg` in web/src/lib/sbtSvg.js.
    ///      Tests on both sides pin the finished card to the same hash.
    function _cardSvg(
        uint256 tokenId,
        address owner,
        PassData memory p,
        string memory tierLabel
    ) internal pure returns (string memory) {
        bool guardian = p.tier == Tier.GUARDIAN;
        string memory ink = guardian ? "#3a3fb5" : "#0b6b4a";

        string memory art = string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 260" font-family="Archivo,\'Helvetica Neue\',Helvetica,Arial,sans-serif" fill="#11211a">',
            '<clipPath id="k"><rect width="420" height="260" rx="14"/></clipPath><g clip-path="url(#k)">',
            '<path fill="#fff" d="M0 0h420v260H0z"/><path fill="', guardian ? "#d9dbf3" : "#cbe5d4", '" d="M318 0h102v260H318z"/>',
            '<path fill="', ink, '" d="M0 224h420v36H0z"/></g>',
            '<rect x=".5" y=".5" width="419" height="259" rx="13.5" fill="none" stroke="#11211a" stroke-opacity=".16"/>',
            '<g transform="translate(24 22) scale(.5)"><path fill="#0b6b4a" d="M19.2 1H44.8L63 19.2V34.8L35 6.8 18.8 23 36.8 41 29 48.8 1 20.8V19.2Z"/>',
            '<path fill="#3a3fb5" d="M44.8 63H19.2L1 44.8V29.2L29 57.2 45.2 41 27.2 23 35 15.2 63 43.2V44.8Z"/></g>',
            '<text x="65" y="44" font-size="18" font-weight="700">SigilPass</text>'
        );
        string memory details = string.concat(
            '<text x="24" y="104" font-size="22" font-weight="700" fill="', ink, '">', tierLabel, '</text>',
            '<g font-size="10.5" fill="#4a5f55"><text x="24" y="140">ML-DSA-65 key</text><text x="24" y="182">X Layer address</text></g>',
            '<g font-size="13" font-family="\'IBM Plex Mono\',Consolas,Menlo,monospace"><text x="24" y="156">', _shortHex(p.mlDsaKeyHash),
            '</text><text x="24" y="198">', _shortAddr(owner), '</text></g>',
            '<g font-size="11" fill="#fff"><text x="24" y="246">Verified transactions: ', _toString(p.verifiedTxCount), '</text>',
            '<text x="396" y="246" text-anchor="end">Soulbound No. ', _toString(tokenId), '</text></g>'
        );
        return string.concat(
            art,
            details,
            '<g transform="translate(318 112) scale(.092)" fill="none" stroke="', ink, '" stroke-width="7">',
            _rosette(p.mlDsaKeyHash),
            '</g></svg>'
        );
    }

    // ---- Key Rosette ----

    /// @dev Points per curve, and steps in one full turn of the sine table.
    uint256 private constant STEPS = 240;

    /// @dev sin(0..90 degrees) in 61 steps, scaled by 10,000, two bytes each.
    bytes private constant QUARTER_SINE =
        hex"00000106020b031104150519061c071e081f091e0a1c0b180c120d0a0e000ef30fe310d111bc12a4138814691546162016f617c81895195e1a231ae41b9f1c561d071db41e5b1efe1f9a203120c3214e21d4225422ce234223af2417247824d22527257425bb25fc26352669269526ba26d926f12702270d2710";

    struct Ring {
        int256 radius;
        int256 swing;
        uint256 copies;
        uint256 lobes;
        uint256 cross;
        int256 mix;
        uint256 phase;
    }

    /// @dev Three rings of woven lines drawn from the key hash. Each ring is one closed curve
    ///      reused at `copies` even turns. The copy counts are prime and never divide the lobe
    ///      count, so copies can't land on top of each other.
    function _rosette(bytes32 h) internal pure returns (string memory) {
        int256[] memory sine = _sineTable();
        return string.concat(
            _drawRing("a", sine, _ringFor(h, 760, 200, 13, 8, 8, 3, 5)),
            _drawRing("b", sine, _ringFor(h << 64, 440, 190, 11, 6, 5, 2, 4)),
            _drawRing("c", sine, _ringFor(h << 128, 160, 130, 7, 4, 5, 2, 3))
        );
    }

    /// @dev Reads one ring's shape from the first four bytes of `h`.
    function _ringFor(
        bytes32 h,
        int256 radius,
        int256 swing,
        uint256 copies,
        uint256 lobes,
        uint256 lobeRange,
        uint256 cross,
        uint256 crossRange
    ) private pure returns (Ring memory ring) {
        ring.radius = radius;
        ring.swing = swing;
        ring.copies = copies;
        ring.lobes = lobes + uint8(h[0]) % lobeRange;
        if (ring.lobes >= copies) ring.lobes++;
        ring.cross = cross + uint8(h[1]) % crossRange;
        ring.mix = int256(150 + (uint256(uint8(h[2])) * 700) / 255);
        ring.phase = uint256(uint8(h[3])) % STEPS;
    }

    function _sineTable() private pure returns (int256[] memory sine) {
        bytes memory quarter = QUARTER_SINE;
        sine = new int256[](STEPS);
        for (uint256 i = 0; i <= 60; i++) {
            int256 v = int256((uint256(uint8(quarter[i * 2])) << 8) | uint8(quarter[i * 2 + 1]));
            sine[i] = v;
            sine[120 - i] = v;
            sine[120 + i] = -v;
            sine[(240 - i) % STEPS] = -v;
        }
    }

    function _curve(int256[] memory sine, Ring memory ring) private pure returns (string memory) {
        bytes memory out = new bytes(STEPS * 10); // each point is at most "-960 -960 "
        uint256 len;
        for (uint256 k = 0; k < STEPS; k++) {
            int256 r = _radiusAt(sine, ring, k);
            if (k != 0) out[len++] = " ";
            len = _writeInt(out, len, (r * sine[(k + 60) % STEPS]) / 1e11);
            out[len++] = " ";
            len = _writeInt(out, len, (r * sine[k]) / 1e11);
        }
        assembly ("memory-safe") {
            mstore(out, len)
        }
        return string(out);
    }

    /// @dev Distance from the centre at step `k`, scaled by 1e7.
    function _radiusAt(int256[] memory sine, Ring memory ring, uint256 k) private pure returns (int256) {
        int256 main = ring.mix * sine[(ring.lobes * k + ring.phase) % STEPS];
        int256 second = (1000 - ring.mix) * sine[(ring.cross * k) % STEPS];
        return ring.radius * 1e7 + ring.swing * (main + second);
    }

    /// @dev Writes a whole number between -999 and 999 and returns the new length.
    function _writeInt(bytes memory out, uint256 at, int256 value) private pure returns (uint256) {
        if (value < 0) {
            out[at++] = "-";
            value = -value;
        }
        uint256 v = uint256(value);
        if (v >= 100) out[at++] = bytes1(uint8(48 + v / 100));
        if (v >= 10) out[at++] = bytes1(uint8(48 + (v / 10) % 10));
        out[at++] = bytes1(uint8(48 + v % 10));
        return at;
    }

    function _drawRing(string memory id, int256[] memory sine, Ring memory ring)
        private
        pure
        returns (string memory out)
    {
        out = string.concat('<path id="', id, '" d="M', _curve(sine, ring), 'Z"/>');
        for (uint256 j = 1; j < ring.copies; j++) {
            uint256 turn = (j * 36000) / ring.copies; // hundredths of a degree
            out = string.concat(
                out,
                '<use href="#', id, '" transform="rotate(', _toString(turn / 100), turn % 100 < 10 ? ".0" : ".", _toString(turn % 100), ')"/>'
            );
        }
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
