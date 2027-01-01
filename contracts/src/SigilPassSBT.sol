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
 *  - `linkWallet` re-binds a pass to a new address on the key holder's signature. An address can
 *    also send back a pass it didn't ask for with `returnPass`. Nothing else changes a pass's
 *    address: ERC-721 transfers and approvals always revert.
 *  - `setRecoveryKey` + `rotateKeyWithSLHDSA` replace a lost or stolen ML-DSA-65 key using an
 *    SLH-DSA-SHA2-128s paper backup, checked by precompile `0x786c61796572...0101`. The old key's
 *    vouchers follow with `SigilVault.recoverVouchers`.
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

    /// @notice Goes up by one with every signed change to a pass, so no signature works twice.
    mapping(uint256 => uint64) public passNonce;
    /// @notice keccak256 of the pass's 32-byte SLH-DSA recovery public key, or zero if unset.
    mapping(uint256 => bytes32) public recoveryHashOf;
    /// @notice Keys that were rotated out. They can never hold a pass again.
    mapping(bytes32 => bool) public retiredKey;
    /// @notice The key that replaced each retired key.
    mapping(bytes32 => bytes32) public successorOf;
    /// @notice Addresses that sent back a pass. From then on only they can put one on themselves.
    mapping(address => bool) public selfLinkOnly;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event VaultLinked(address indexed vault);
    event PassMinted(uint256 indexed tokenId, address indexed owner, bytes32 indexed mlDsaKeyHash, Tier tier);
    event PassActivityRecorded(uint256 indexed tokenId, uint32 newTxCount);
    event PassTierUpgraded(uint256 indexed tokenId, Tier newTier);
    event WalletLinked(uint256 indexed tokenId, address indexed previousOwner, address indexed newOwner);
    event RecoveryKeySet(uint256 indexed tokenId, bytes32 indexed slhDsaRecoveryHash);
    event PassReturned(uint256 indexed tokenId, address indexed previousOwner, address indexed parkedAt);
    event PassKeyRotated(uint256 indexed tokenId, bytes32 indexed oldKeyHash, bytes32 indexed newKeyHash);

    error SoulboundTransferBlocked();
    error AlreadyHasPass();
    error KeyAlreadyBound();
    error InvalidMLDSAProof();
    error Unauthorized();
    error TokenDoesNotExist();
    error VaultAlreadySet();
    error ZeroAddress();
    error ZeroRecoveryHash();
    error RecoveryAlreadySet();
    error NoRecoveryKey();
    error WrongRecoveryKey();
    error InvalidSLHDSAProof();
    error KeyRetired();
    error SelfLinkOnly();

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
        // A retired key can still claim vouchers, it just doesn't earn a pass.
        if (retiredKey[mlDsaKeyHash]) return 0;
        // The claim still goes through. The holder can mint the pass from their own wallet.
        if (selfLinkOnly[recipient]) return 0;
        tokenId = _mint(recipient, mlDsaKeyHash, tier);
        // The vault records the claim itself right after this, so it isn't counted twice.
        passData[tokenId].verifiedTxCount = 0;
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
        if (retiredKey[keyHash]) revert KeyRetired();
        if (selfLinkOnly[recipient] && msg.sender != recipient) revert SelfLinkOnly();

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

    // ---- Wallet Linking (ML-DSA-65 via `...0100`) ----

    function linkWalletDigest(uint256 tokenId, address newOwner, uint64 nonce) public view returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                "SIGILPASS_LINK_WALLET_V1",
                block.chainid,
                address(this),
                tokenId,
                passData[tokenId].mlDsaKeyHash,
                newOwner,
                nonce
            )
        );
    }

    /// @notice Moves the signer's pass to `newOwner`, for example from a browser key to an OKX
    ///         Wallet. Anyone can submit it, but only the pass's own ML-DSA-65 key can sign it.
    function linkWallet(
        address newOwner,
        bytes calldata mlDsaPubKey,
        bytes calldata mlDsaSig
    ) external returns (uint256 tokenId) {
        if (newOwner == address(0)) revert ZeroAddress();
        tokenId = _passOfKey(mlDsaPubKey);
        if (tokenOfOwner[newOwner] != 0) revert AlreadyHasPass();
        if (selfLinkOnly[newOwner] && msg.sender != newOwner) revert SelfLinkOnly();

        bytes32 digest = linkWalletDigest(tokenId, newOwner, passNonce[tokenId]);
        if (!XLayerPQ.verifyMLDSA65(mlDsaPubKey, mlDsaSig, digest)) revert InvalidMLDSAProof();

        passNonce[tokenId]++;
        address previousOwner = _move(tokenId, newOwner);
        emit WalletLinked(tokenId, previousOwner, newOwner);
    }

    /// @notice Sends back a pass that someone else put on the caller's address. Without this, a
    ///         stranger's pass would stop the caller from ever holding their own.
    /// @dev The pass still belongs to its ML-DSA-65 key, which can link it somewhere else, so a
    ///      stolen wallet can't destroy one. It waits at an address made from its number.
    function returnPass() external returns (uint256 tokenId) {
        tokenId = tokenOfOwner[msg.sender];
        if (tokenId == 0) revert TokenDoesNotExist();
        address parkedAt;
        for (uint256 salt = 0; parkedAt == address(0) || tokenOfOwner[parkedAt] != 0; salt++) {
            parkedAt = address(uint160(uint256(keccak256(abi.encodePacked("SIGILPASS_PARKED_V1", tokenId, salt)))));
        }
        selfLinkOnly[msg.sender] = true;
        _move(tokenId, parkedAt);
        emit PassReturned(tokenId, msg.sender, parkedAt);
    }

    function _move(uint256 tokenId, address newOwner) private returns (address previousOwner) {
        previousOwner = _ownerOf[tokenId];
        delete tokenOfOwner[previousOwner];
        _ownerOf[tokenId] = newOwner;
        tokenOfOwner[newOwner] = tokenId;
        emit Transfer(previousOwner, newOwner, tokenId);
    }

    // ---- Personal Recovery (SLH-DSA-SHA2-128s via `...0101`) ----

    function setRecoveryKeyDigest(uint256 tokenId, bytes32 slhDsaRecoveryHash, uint64 nonce)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encodePacked(
                "SIGILPASS_SET_RECOVERY_V1",
                block.chainid,
                address(this),
                tokenId,
                passData[tokenId].mlDsaKeyHash,
                slhDsaRecoveryHash,
                nonce
            )
        );
    }

    /// @notice Binds a recovery key to the signer's pass. This works once: if the ML-DSA-65 key
    ///         could replace the recovery key, whoever stole it could lock the holder out. To
    ///         change it later, pass `nextRecoveryHash` to `rotateKeyWithSLHDSA`.
    function setRecoveryKey(
        bytes32 slhDsaRecoveryHash,
        bytes calldata mlDsaPubKey,
        bytes calldata mlDsaSig
    ) external returns (uint256 tokenId) {
        if (slhDsaRecoveryHash == bytes32(0)) revert ZeroRecoveryHash();
        tokenId = _passOfKey(mlDsaPubKey);
        if (recoveryHashOf[tokenId] != bytes32(0)) revert RecoveryAlreadySet();

        bytes32 digest = setRecoveryKeyDigest(tokenId, slhDsaRecoveryHash, passNonce[tokenId]);
        if (!XLayerPQ.verifyMLDSA65(mlDsaPubKey, mlDsaSig, digest)) revert InvalidMLDSAProof();

        passNonce[tokenId]++;
        recoveryHashOf[tokenId] = slhDsaRecoveryHash;
        emit RecoveryKeySet(tokenId, slhDsaRecoveryHash);
    }

    function rotateKeyDigest(uint256 tokenId, bytes32 newKeyHash, bytes32 nextRecoveryHash, uint64 nonce)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encodePacked(
                "SIGILPASS_ROTATE_KEY_V1",
                block.chainid,
                address(this),
                tokenId,
                passData[tokenId].mlDsaKeyHash,
                newKeyHash,
                nextRecoveryHash,
                nonce
            )
        );
    }

    /**
     * @notice Replaces a pass's lost or stolen ML-DSA-65 key using its SLH-DSA recovery key.
     * @dev Both keys sign the same digest. The recovery key authorizes the change, and the new
     *      key proves it exists, so nobody can tie a stranger's key to their own pass.
     * @param nextRecoveryHash Replacement recovery key hash, or zero to keep the current one.
     */
    function rotateKeyWithSLHDSA(
        uint256 tokenId,
        bytes32 nextRecoveryHash,
        bytes calldata newMlDsaPubKey,
        bytes calldata newMlDsaSig,
        bytes calldata slhDsaPubKey,
        bytes calldata slhDsaSig
    ) external {
        if (_ownerOf[tokenId] == address(0)) revert TokenDoesNotExist();
        bytes32 recoveryHash = recoveryHashOf[tokenId];
        if (recoveryHash == bytes32(0)) revert NoRecoveryKey();
        if (XLayerPQ.keyFingerprint(slhDsaPubKey) != recoveryHash) revert WrongRecoveryKey();

        bytes32 newKeyHash = XLayerPQ.keyFingerprint(newMlDsaPubKey);
        if (tokenOfKeyHash[newKeyHash] != 0) revert KeyAlreadyBound();
        if (retiredKey[newKeyHash]) revert KeyRetired();

        bytes32 digest = rotateKeyDigest(tokenId, newKeyHash, nextRecoveryHash, passNonce[tokenId]);
        if (!XLayerPQ.verifySLHDSA128s(slhDsaPubKey, digest, slhDsaSig)) revert InvalidSLHDSAProof();
        if (!XLayerPQ.verifyMLDSA65(newMlDsaPubKey, newMlDsaSig, digest)) revert InvalidMLDSAProof();

        passNonce[tokenId]++;
        bytes32 oldKeyHash = passData[tokenId].mlDsaKeyHash;
        delete tokenOfKeyHash[oldKeyHash];
        retiredKey[oldKeyHash] = true;
        successorOf[oldKeyHash] = newKeyHash;
        tokenOfKeyHash[newKeyHash] = tokenId;
        passData[tokenId].mlDsaKeyHash = newKeyHash;
        if (nextRecoveryHash != bytes32(0)) {
            recoveryHashOf[tokenId] = nextRecoveryHash;
            emit RecoveryKeySet(tokenId, nextRecoveryHash);
        }
        emit PassKeyRotated(tokenId, oldKeyHash, newKeyHash);
    }

    /// @notice The key now in use where `keyHash` once was, or `keyHash` itself if it wasn't replaced.
    /// @dev A retired key can never hold a pass again, so these links can't form a circle.
    function currentKey(bytes32 keyHash) external view returns (bytes32) {
        while (successorOf[keyHash] != bytes32(0)) keyHash = successorOf[keyHash];
        return keyHash;
    }

    function _passOfKey(bytes calldata mlDsaPubKey) private view returns (uint256 tokenId) {
        tokenId = tokenOfKeyHash[XLayerPQ.keyFingerprint(mlDsaPubKey)];
        if (tokenId == 0) revert TokenDoesNotExist();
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

    /// @dev Writes the ring's points straight into one buffer. For each step k:
    ///      r = radius * 1e7 + swing * (mix * sin(lobes * k + phase) + (1000 - mix) * sin(cross * k))
    ///      x = r * cos(k) / 1e11, y = r * sin(k) / 1e11, rounded toward zero.
    function _curve(int256[] memory sine, Ring memory ring) private pure returns (string memory out) {
        assembly ("memory-safe") {
            // Appends a whole number between -999 and 999, returning the next free position.
            function writeInt(at, value) -> next {
                if slt(value, 0) {
                    mstore8(at, 45)
                    at := add(at, 1)
                    value := sub(0, value)
                }
                if gt(value, 99) {
                    mstore8(at, add(48, div(value, 100)))
                    at := add(at, 1)
                }
                if gt(value, 9) {
                    mstore8(at, add(48, mod(div(value, 10), 10)))
                    at := add(at, 1)
                }
                mstore8(at, add(48, mod(value, 10)))
                next := add(at, 1)
            }

            let table := add(sine, 32)
            let swing := mload(add(ring, 0x20))
            let lobes := mload(add(ring, 0x60))
            let cross := mload(add(ring, 0x80))
            let mix := mload(add(ring, 0xa0))
            let phase := mload(add(ring, 0xc0))

            out := mload(0x40)
            let at := add(out, 32)
            for { let k := 0 } lt(k, 240) { k := add(k, 1) } {
                let r := add(
                    mul(mix, mload(add(table, shl(5, mod(add(mul(lobes, k), phase), 240))))),
                    mul(sub(1000, mix), mload(add(table, shl(5, mod(mul(cross, k), 240)))))
                )
                r := add(mul(mload(ring), 10000000), mul(swing, r))
                if k {
                    mstore8(at, 32)
                    at := add(at, 1)
                }
                at := writeInt(at, sdiv(mul(r, mload(add(table, shl(5, mod(add(k, 60), 240))))), 100000000000))
                mstore8(at, 32)
                at := writeInt(add(at, 1), sdiv(mul(r, mload(add(table, shl(5, k)))), 100000000000))
            }
            mstore(out, sub(sub(at, out), 32))
            mstore(0x40, and(add(at, 63), not(31)))
        }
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

    /// @dev Standard padded base64, three bytes at a time.
    function _base64(bytes memory data) internal pure returns (string memory result) {
        bytes memory table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        assembly ("memory-safe") {
            result := mload(0x40)
            let len := mload(data)
            let encodedLen := shl(2, div(add(len, 2), 3))
            let out := add(result, 32)
            mstore(0x40, and(add(add(out, encodedLen), 63), not(31)))
            mstore(result, encodedLen)

            // Table lookups read one byte: mload(tableBase + i) ends on character i.
            let tableBase := add(table, 1)
            let end := add(data, len)
            // Bytes past the end must read as zero for the last group.
            let tail := add(add(data, 32), len)
            let saved := mload(tail)
            mstore(tail, 0)
            for { let ptr := data } lt(ptr, end) { ptr := add(ptr, 3) } {
                let group := mload(add(ptr, 3))
                mstore8(out, mload(add(tableBase, and(shr(18, group), 63))))
                mstore8(add(out, 1), mload(add(tableBase, and(shr(12, group), 63))))
                mstore8(add(out, 2), mload(add(tableBase, and(shr(6, group), 63))))
                mstore8(add(out, 3), mload(add(tableBase, and(group, 63))))
                out := add(out, 4)
            }
            mstore(tail, saved)

            let rest := mod(len, 3)
            if rest {
                mstore8(sub(out, 1), 61)
                if eq(rest, 1) { mstore8(sub(out, 2), 61) }
            }
        }
    }
}
