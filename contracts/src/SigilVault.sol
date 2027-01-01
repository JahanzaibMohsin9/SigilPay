// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {XLayerPQ} from "./libraries/XLayerPQ.sol";
import {MerkleProofLib} from "./libraries/MerkleProofLib.sol";
import {SigilPassSBT} from "./SigilPassSBT.sol";

/**
 * @title SigilVault
 * @notice Post-Quantum Programmable Voucher, Private Community Drop, and Merchant Settlement Rail
 *         built natively for X Layer Mainnet (Chain ID 196).
 *
 * Security & Cryptography Architecture:
 *  - Tier 1 Operational Authority: FIPS 204 ML-DSA-65 verified natively by X Layer precompile
 *    `0x786c617965720000000000000000000000000100` (voucher claims, offline QR bills, bounded
 *    spending passes, and 2-of-3 operational guardian actions).
 *  - Tier 2 Orthogonal Cold Authority: FIPS 205 SLH-DSA-SHA2-128s verified natively by X Layer
 *    precompile `0x786c617965720000000000000000000000000101` (2-of-3 stateless hash-based
 *    emergency freeze, unfreeze, and ML-DSA guardian key rotation).
 *  - Accounting Invariant (verifiable at every block):
 *    totalFunded == unclaimedBalance + totalHeldInVouchers + totalPaidToMerchants + totalFeesCollected + totalRefunded
 */
contract SigilVault {
    /// @notice Lets apps tell this vault from the first deployment, which has no version.
    uint256 public constant VERSION = 2;
    /// @notice A bill signed with this nonce can settle in any order. Its bill number still stops
    ///         it from being paid twice.
    uint64 public constant ANY_ORDER = type(uint64).max;
    uint256 public constant MAX_FEE_BPS = 500; // Hard cap: 5.00%
    uint256 public constant BPS_DENOMINATOR = 10_000;
    /// @notice Keeps `refundExpired` affordable. Existing sponsors can always add more.
    uint256 public constant MAX_SPONSORS = 100;
    /// @dev Enough for a smart wallet to receive OKB, too little to use up the refund's gas.
    uint256 private constant REFUND_CALL_GAS = 50_000;
    /// @dev More than one bill ever needs. See `settleBills`.
    uint256 private constant GAS_PER_BILL = 300_000;

    SigilPassSBT public immutable sbt;
    address public immutable feeTreasury;
    uint16 public immutable feeBps; // e.g. 50 = 0.50% commercial settlement fee

    uint256 public nextCampaignId = 1;
    uint256 private _reentrancyLock = 1;

    struct Campaign {
        uint256 id;
        address creator;
        address asset; // address(0) = native OKB; otherwise ERC-20 (USDT, USDG, etc.)
        uint256 voucherAmount;
        uint64 expiresAt;
        uint32 round;
        bool openMerchants; // true = any address can redeem; false = approvedMerchant only
        bool frozen;
        bool refunded;
        bytes32 merkleRoot; // bytes32(0) = public open drop; non-zero = private Merkle eligibility list
        bytes32 accessCodeHash; // optional drop code hash for public drops
        bytes32[3] mlDsaGuardians;
        bytes32[3] slhDsaColdGuardians;
        uint64 guardianNonce;
        // Exact accounting fields
        uint256 totalFunded;
        uint256 unclaimedBalance;
        uint256 totalHeldInVouchers;
        uint256 totalPaidToMerchants;
        uint256 totalFeesCollected;
        uint256 totalRefunded;
        uint32 claimCount;
        uint32 redemptionCount;
        string title;
    }

    struct Voucher {
        uint256 campaignId;
        bytes32 mlDsaKeyHash;
        address owner;
        uint256 balance;
        uint64 nonce;
        bool active;
        bool cancelled;
    }

    struct SpendingPass {
        bytes32 voucherId;
        bytes32 passKeyHash;
        address merchantLimit; // address(0) = any approved merchant of the campaign
        uint256 maxAmount;
        uint256 spent;
        uint32 maxUses;
        uint32 uses;
        uint64 expiresAt;
        bool active;
    }

    struct CreateCampaignParams {
        string title;
        address asset;
        uint256 voucherAmount;
        uint64 expiresAt;
        bool openMerchants;
        bytes32 merkleRoot;
        bytes32 accessCodeHash;
        bytes32[3] mlDsaGuardians;
        bytes32[3] slhDsaColdGuardians;
        address[] initialMerchants;
        uint256 initialFunding;
    }

    struct RedeemRequest {
        bytes32 voucherId;
        address merchant;
        uint256 amount;
        bytes32 billId;
        uint64 nonce; // the voucher's next nonce, or ANY_ORDER
        uint64 deadline;
        bytes mlDsaPubKey;
        bytes mlDsaSig;
    }

    struct DualSigBundle {
        bytes pkA;
        bytes sigA;
        bytes pkB;
        bytes sigB;
    }

    mapping(uint256 => Campaign) private _campaigns;
    mapping(uint256 => mapping(address => bool)) public approvedMerchant;
    mapping(uint256 => mapping(bytes32 => bool)) public nullifierUsed;
    mapping(uint256 => address[]) private _campaignSponsors;
    mapping(uint256 => mapping(address => uint256)) public sponsorContribution;

    mapping(bytes32 => Voucher) public vouchers;
    mapping(bytes32 => SpendingPass) public spendingPasses;
    /// @notice Bills paid, by voucher. Kept per voucher so nobody can block a bill by using its number first.
    mapping(bytes32 => mapping(bytes32 => bool)) public billSettled;
    /// @notice Refunds that couldn't be delivered, by asset and sponsor. See `withdrawRefund`.
    mapping(address => mapping(address => uint256)) public refundOwed;

    // ---- Events (Strictly zero PII) ----
    event CampaignCreated(
        uint256 indexed campaignId,
        address indexed creator,
        address indexed asset,
        uint256 voucherAmount,
        uint256 initialFunding,
        uint64 expiresAt,
        bytes32 merkleRoot,
        string title
    );
    event CampaignFunded(uint256 indexed campaignId, address indexed sponsor, uint256 amount);
    event MerchantStatusUpdated(uint256 indexed campaignId, address indexed merchant, bool approved);
    event VoucherClaimed(
        uint256 indexed campaignId,
        bytes32 indexed voucherId,
        bytes32 indexed mlDsaKeyHash,
        address owner,
        uint256 amount,
        uint32 round
    );
    event VoucherRedeemed(
        uint256 indexed campaignId,
        bytes32 indexed voucherId,
        address indexed merchant,
        bytes32 billId,
        uint256 grossAmount,
        uint256 merchantNet,
        uint256 protocolFee,
        bool viaSpendingPass
    );
    event BillSkipped(bytes32 indexed voucherId, bytes32 indexed billId, bytes4 reason);
    event VoucherRecovered(
        uint256 indexed campaignId, bytes32 indexed fromVoucherId, bytes32 indexed toVoucherId, uint256 amount
    );
    event SpendingPassGranted(
        bytes32 indexed voucherId,
        bytes32 indexed passId,
        bytes32 passKeyHash,
        address merchantLimit,
        uint256 maxAmount,
        uint32 maxUses,
        uint64 expiresAt
    );
    event SpendingPassRevoked(bytes32 indexed voucherId, bytes32 indexed passId);
    event VoucherCancelled(uint256 indexed campaignId, bytes32 indexed voucherId, uint256 returnedAmount);
    event RoundAdvanced(uint256 indexed campaignId, uint32 newRound, bytes32 newMerkleRoot);
    event CampaignFreezeChanged(uint256 indexed campaignId, bool frozen, string scheme);
    event GuardiansRotated(uint256 indexed campaignId, bytes32[3] newMlDsaGuardians);
    event CampaignRefunded(uint256 indexed campaignId, uint256 totalReturned, uint256 sponsorCount);
    event SponsorRefundPaid(uint256 indexed campaignId, address indexed sponsor, uint256 amount);
    event SponsorRefundHeld(uint256 indexed campaignId, address indexed sponsor, uint256 amount);
    event HeldRefundWithdrawn(address indexed asset, address indexed sponsor, address indexed to, uint256 amount);

    // ---- Errors ----
    error Reentrancy();
    error InvalidFee();
    error ZeroAddress();
    error InvalidAmount();
    error InvalidExpiry();
    error DuplicateGuardian();
    error CampaignNotFound();
    error CampaignFrozen();
    error CampaignExpired();
    error CampaignNotExpired();
    error CampaignAlreadyRefunded();
    error NothingToRefund();
    error InvalidMerkleProof();
    error InvalidAccessCode();
    error NullifierAlreadyUsed();
    error InsufficientPoolBalance();
    error InvalidMLDSASignature();
    error InvalidSLHDSASignature();
    error UnauthorizedGuardian();
    error DuplicateGuardianSigner();
    error VoucherInactive();
    error MerchantNotApproved();
    error BillAlreadySettled();
    error BillExpired();
    error InvalidNonce();
    error InsufficientVoucherBalance();
    error PassInactive();
    error PassExpired();
    error PassLimitExceeded();
    error PassMerchantMismatch();
    error TokenTransferFailed();
    error NativeTransferFailed();
    error UnexpectedMsgValue();
    error NotAToken();
    error TooManySponsors();
    error CampaignNumberTaken();
    error NotEnoughGas();
    error OnlySelf();
    error KeyNotReplaced();

    modifier nonReentrant() {
        if (_reentrancyLock != 1) revert Reentrancy();
        _reentrancyLock = 2;
        _;
        _reentrancyLock = 1;
    }

    constructor(address _sbt, address _feeTreasury, uint16 _feeBps) {
        if (_sbt == address(0) || _feeTreasury == address(0)) revert ZeroAddress();
        if (_feeBps > MAX_FEE_BPS) revert InvalidFee();
        sbt = SigilPassSBT(_sbt);
        feeTreasury = _feeTreasury;
        feeBps = _feeBps;
    }

    // ---- Views & Read Helpers ----

    function getCampaign(uint256 campaignId) external view returns (Campaign memory) {
        Campaign memory c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();
        return c;
    }

    function getCampaignSponsors(uint256 campaignId) external view returns (address[] memory) {
        return _campaignSponsors[campaignId];
    }

    /// @notice What a key holds in `count` campaigns, starting at `firstId`. Saves apps one read each.
    function vouchersOfKey(bytes32 mlDsaKeyHash, uint256 firstId, uint256 count)
        external
        view
        returns (Voucher[] memory list)
    {
        list = new Voucher[](count);
        for (uint256 i = 0; i < count; i++) {
            list[i] = vouchers[computeVoucherId(firstId + i, mlDsaKeyHash)];
        }
    }

    function checkAccountingInvariant(uint256 campaignId) external view returns (bool ok, uint256 lhs, uint256 rhs) {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();
        lhs = c.totalFunded;
        rhs =
            c.unclaimedBalance +
            c.totalHeldInVouchers +
            c.totalPaidToMerchants +
            c.totalFeesCollected +
            c.totalRefunded;
        ok = (lhs == rhs);
    }

    /// @notice Direct read-only wrapper to let clients & judges test X Layer's ML-DSA-65 precompile via the vault.
    function verifyMLDSA65Direct(
        bytes calldata pk,
        bytes calldata sig,
        bytes32 digest
    ) external view returns (bool) {
        return XLayerPQ.verifyMLDSA65(pk, sig, digest);
    }

    /// @notice Direct read-only wrapper to let clients & judges test X Layer's SLH-DSA-SHA2-128s precompile via the vault.
    function verifySLHDSADirect(
        bytes calldata pk,
        bytes32 digest,
        bytes calldata sig
    ) external view returns (bool) {
        return XLayerPQ.verifySLHDSA128s(pk, digest, sig);
    }

    // ---- Domain-Separated Digests ----

    function computeVoucherId(uint256 campaignId, bytes32 mlDsaKeyHash) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("SIGIL_VOUCHER_V1", campaignId, mlDsaKeyHash));
    }

    function computePassId(bytes32 voucherId, bytes32 passKeyHash) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("SIGIL_PASS_V1", voucherId, passKeyHash));
    }

    function claimDigest(
        uint256 campaignId,
        uint32 round,
        bytes32 nullifier,
        bytes32 mlDsaKeyHash,
        address owner
    ) public view returns (bytes32) {
        return
            keccak256(
                abi.encodePacked(
                    "SIGIL_CLAIM_V1",
                    block.chainid,
                    address(this),
                    campaignId,
                    round,
                    nullifier,
                    mlDsaKeyHash,
                    owner
                )
            );
    }

    function redeemDigest(
        bytes32 voucherId,
        address merchant,
        uint256 amount,
        bytes32 billId,
        uint64 nonce,
        uint64 deadline
    ) public view returns (bytes32) {
        return
            keccak256(
                abi.encodePacked(
                    "SIGIL_REDEEM_V1",
                    block.chainid,
                    address(this),
                    voucherId,
                    merchant,
                    amount,
                    billId,
                    nonce,
                    deadline
                )
            );
    }

    function grantPassDigest(
        bytes32 voucherId,
        bytes32 passKeyHash,
        address merchantLimit,
        uint256 maxAmount,
        uint32 maxUses,
        uint64 expiresAt,
        uint64 voucherNonce
    ) public view returns (bytes32) {
        return
            keccak256(
                abi.encodePacked(
                    "SIGIL_GRANT_PASS_V1",
                    block.chainid,
                    address(this),
                    voucherId,
                    passKeyHash,
                    merchantLimit,
                    maxAmount,
                    maxUses,
                    expiresAt,
                    voucherNonce
                )
            );
    }

    function revokePassDigest(
        bytes32 voucherId,
        bytes32 passId,
        uint64 voucherNonce
    ) public view returns (bytes32) {
        return
            keccak256(
                abi.encodePacked(
                    "SIGIL_REVOKE_PASS_V1",
                    block.chainid,
                    address(this),
                    voucherId,
                    passId,
                    voucherNonce
                )
            );
    }

    function passRedeemDigest(
        bytes32 passId,
        address merchant,
        uint256 amount,
        bytes32 billId,
        uint32 passUses,
        uint64 deadline
    ) public view returns (bytes32) {
        return
            keccak256(
                abi.encodePacked(
                    "SIGIL_PASS_REDEEM_V1",
                    block.chainid,
                    address(this),
                    passId,
                    merchant,
                    amount,
                    billId,
                    passUses,
                    deadline
                )
            );
    }

    function guardianActionDigest(
        uint256 campaignId,
        uint64 nonce,
        bytes32 actionHash
    ) public view returns (bytes32) {
        return
            keccak256(
                abi.encodePacked(
                    "SIGIL_GUARDIAN_V1",
                    block.chainid,
                    address(this),
                    campaignId,
                    nonce,
                    actionHash
                )
            );
    }

    // ---- Campaign Lifecycle ----

    function createCampaign(CreateCampaignParams calldata p)
        external
        payable
        nonReentrant
        returns (uint256 campaignId)
    {
        return _create(p);
    }

    /// @notice Creates a campaign only if it gets the number `expectedId`. Private claim codes depend
    ///         on the number, so this stops a campaign from launching with codes that don't work.
    function createCampaignAs(uint256 expectedId, CreateCampaignParams calldata p)
        external
        payable
        nonReentrant
        returns (uint256)
    {
        if (nextCampaignId != expectedId) revert CampaignNumberTaken();
        return _create(p);
    }

    function _create(CreateCampaignParams calldata p) internal returns (uint256 campaignId) {
        if (p.voucherAmount == 0) revert InvalidAmount();
        if (p.expiresAt <= block.timestamp) revert InvalidExpiry();
        // A call to an address with no code succeeds, so a missing token would look like a funded pool.
        if (p.asset != address(0) && p.asset.code.length == 0) revert NotAToken();
        _requireDistinctGuardians(p.mlDsaGuardians);
        _requireDistinctGuardians(p.slhDsaColdGuardians);

        campaignId = nextCampaignId++;
        Campaign storage c = _campaigns[campaignId];
        c.id = campaignId;
        c.creator = msg.sender;
        c.asset = p.asset;
        c.voucherAmount = p.voucherAmount;
        c.expiresAt = p.expiresAt;
        c.round = 1;
        c.openMerchants = p.openMerchants;
        c.merkleRoot = p.merkleRoot;
        c.accessCodeHash = p.accessCodeHash;
        c.mlDsaGuardians = p.mlDsaGuardians;
        c.slhDsaColdGuardians = p.slhDsaColdGuardians;
        c.title = p.title;

        for (uint256 i = 0; i < p.initialMerchants.length; i++) {
            address m = p.initialMerchants[i];
            if (m != address(0)) {
                approvedMerchant[campaignId][m] = true;
                emit MerchantStatusUpdated(campaignId, m, true);
            }
        }

        uint256 funded = _collectFunds(p.asset, msg.sender, p.initialFunding);
        if (funded > 0) {
            _recordSponsorFunding(c, msg.sender, funded);
        }

        emit CampaignCreated(
            campaignId,
            msg.sender,
            p.asset,
            p.voucherAmount,
            funded,
            p.expiresAt,
            p.merkleRoot,
            p.title
        );
    }

    function fundCampaign(uint256 campaignId, uint256 amount) external payable nonReentrant {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();
        if (c.refunded) revert CampaignAlreadyRefunded();
        if (block.timestamp >= c.expiresAt) revert CampaignExpired();

        uint256 funded = _collectFunds(c.asset, msg.sender, amount);
        if (funded == 0) revert InvalidAmount();
        _recordSponsorFunding(c, msg.sender, funded);
        emit CampaignFunded(campaignId, msg.sender, funded);
    }

    // ---- Post-Quantum Voucher Claim (ML-DSA-65 + Auto-Mint SigilPass SBT) ----

    /**
     * @notice Claims a voucher by proving ML-DSA-65 key control via X Layer's precompile `...0100`.
     *         Can be submitted directly by the user OR sponsored gaslessly by a relayer.
     *         Automatically mints a soulbound SigilPass SBT to `owner` on first claim.
     */
    function claimVoucher(
        uint256 campaignId,
        bytes32 nullifier,
        bytes32[] calldata merkleProof,
        string calldata accessCode,
        address owner,
        bytes calldata mlDsaPubKey,
        bytes calldata mlDsaSig
    ) external nonReentrant returns (bytes32 voucherId) {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();
        bytes32 keyHash = XLayerPQ.keyFingerprint(mlDsaPubKey);

        // Enforce eligibility mode
        if (c.merkleRoot != bytes32(0)) {
            bytes32 leaf = keccak256(abi.encodePacked(campaignId, c.round, nullifier));
            if (!MerkleProofLib.verify(merkleProof, c.merkleRoot, leaf)) {
                revert InvalidMerkleProof();
            }
        } else {
            // Public drop: bind nullifier deterministically to (campaignId, round, keyHash)
            bytes32 expectedNullifier = keccak256(abi.encodePacked("SIGIL_OPEN_DROP", campaignId, c.round, keyHash));
            if (nullifier != expectedNullifier) revert InvalidMerkleProof();
            if (c.accessCodeHash != bytes32(0)) {
                if (keccak256(bytes(accessCode)) != c.accessCodeHash) {
                    revert InvalidAccessCode();
                }
            }
        }
        return _claim(c, keyHash, nullifier, c.voucherAmount, owner, mlDsaPubKey, mlDsaSig);
    }

    /// @notice Claims from a private list that gives each person their own amount. The amount is part
    ///         of the list, so nobody can claim more than the creator set for them.
    function claimAmount(
        uint256 campaignId,
        bytes32 nullifier,
        bytes32[] calldata merkleProof,
        uint256 amount,
        address owner,
        bytes calldata mlDsaPubKey,
        bytes calldata mlDsaSig
    ) external nonReentrant returns (bytes32 voucherId) {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();
        if (amount == 0) revert InvalidAmount();
        // 100 bytes, where a fixed-amount leaf has 68 and a tree node 64, so none can pass for another.
        bytes32 leaf = keccak256(abi.encodePacked(campaignId, c.round, nullifier, amount));
        if (c.merkleRoot == bytes32(0) || !MerkleProofLib.verify(merkleProof, c.merkleRoot, leaf)) {
            revert InvalidMerkleProof();
        }
        return _claim(c, XLayerPQ.keyFingerprint(mlDsaPubKey), nullifier, amount, owner, mlDsaPubKey, mlDsaSig);
    }

    function _claim(
        Campaign storage c,
        bytes32 keyHash,
        bytes32 nullifier,
        uint256 amount,
        address owner,
        bytes calldata mlDsaPubKey,
        bytes calldata mlDsaSig
    ) internal returns (bytes32 voucherId) {
        uint256 campaignId = c.id;
        if (c.frozen) revert CampaignFrozen();
        if (block.timestamp >= c.expiresAt) revert CampaignExpired();
        if (owner == address(0)) revert ZeroAddress();
        if (nullifierUsed[campaignId][nullifier]) revert NullifierAlreadyUsed();
        if (c.unclaimedBalance < amount) revert InsufficientPoolBalance();

        // Verify FIPS 204 ML-DSA-65 signature via X Layer native precompile
        bytes32 digest = claimDigest(campaignId, c.round, nullifier, keyHash, owner);
        if (!XLayerPQ.verifyMLDSA65(mlDsaPubKey, mlDsaSig, digest)) {
            revert InvalidMLDSASignature();
        }

        nullifierUsed[campaignId][nullifier] = true;
        c.unclaimedBalance -= amount;
        c.totalHeldInVouchers += amount;
        c.claimCount += 1;

        voucherId = _addToVoucher(campaignId, keyHash, owner, amount);

        // Auto-mint or update soulbound SigilPass PQ SBT
        sbt.mintFromVault(owner, keyHash, SigilPassSBT.Tier.CITIZEN);
        sbt.recordVerifiedTx(keyHash);

        emit VoucherClaimed(campaignId, voucherId, keyHash, owner, amount, c.round);
    }

    /// @dev Opens the key's voucher in this campaign if it has none, or if it was closed before.
    function _addToVoucher(uint256 campaignId, bytes32 keyHash, address owner, uint256 amount)
        internal
        returns (bytes32 voucherId)
    {
        voucherId = computeVoucherId(campaignId, keyHash);
        Voucher storage v = vouchers[voucherId];
        if (!v.active) {
            v.campaignId = campaignId;
            v.mlDsaKeyHash = keyHash;
            v.owner = owner;
            v.active = true;
            v.cancelled = false;
        }
        v.balance += amount;
    }

    /**
     * @notice Moves vouchers from a key that was replaced with a paper backup to the key that
     *         replaced it. Anyone can send this, because the SigilPass contract says which key that
     *         is. Spending passes the old key gave out stop working.
     * @return moved What was moved, in each campaign's own token.
     */
    function recoverVouchers(bytes32 oldKeyHash, uint256[] calldata campaignIds)
        external
        nonReentrant
        returns (uint256[] memory moved)
    {
        bytes32 newKeyHash = sbt.currentKey(oldKeyHash);
        if (newKeyHash == oldKeyHash) revert KeyNotReplaced();
        moved = new uint256[](campaignIds.length);
        for (uint256 i = 0; i < campaignIds.length; i++) {
            bytes32 fromId = computeVoucherId(campaignIds[i], oldKeyHash);
            Voucher storage from = vouchers[fromId];
            uint256 amount = from.balance;
            if (!from.active || amount == 0) continue;
            from.balance = 0;
            from.active = false;
            moved[i] = amount;
            bytes32 toId = _addToVoucher(campaignIds[i], newKeyHash, from.owner, amount);
            emit VoucherRecovered(campaignIds[i], fromId, toId, amount);
        }
    }

    // ---- Merchant Checkout & Offline QR Batch Settlement (ML-DSA-65) ----

    function redeemVoucher(RedeemRequest calldata req) external nonReentrant {
        _processRedeem(req);
    }

    /// @notice Settles several bills, or none of them if any one is refused.
    function batchRedeemVouchers(RedeemRequest[] calldata reqs) external nonReentrant {
        uint256 len = reqs.length;
        for (uint256 i = 0; i < len; ) {
            _processRedeem(reqs[i]);
            unchecked {
                ++i;
            }
        }
    }

    /**
     * @notice Settles every bill that can be paid and skips the rest, so one customer who has already
     *         spent their voucher can't hold up a shop's whole day of offline bills.
     * @return paid Which bills were paid. `BillSkipped` says why each of the others wasn't.
     */
    function settleBills(RedeemRequest[] calldata reqs) external nonReentrant returns (bool[] memory paid) {
        paid = new bool[](reqs.length);
        for (uint256 i = 0; i < reqs.length; i++) {
            // Without this, too little gas would make a good bill look like one that was refused.
            if (gasleft() < GAS_PER_BILL) revert NotEnoughGas();
            try this.settleOne(reqs[i]) {
                paid[i] = true;
            } catch (bytes memory reason) {
                emit BillSkipped(reqs[i].voucherId, reqs[i].billId, bytes4(reason));
            }
        }
    }

    /// @dev Only for `settleBills`, which needs a call of its own to undo a refused bill.
    function settleOne(RedeemRequest calldata req) external {
        if (msg.sender != address(this)) revert OnlySelf();
        _processRedeem(req);
    }

    function _processRedeem(RedeemRequest calldata req) internal {
        Voucher storage v = vouchers[req.voucherId];
        if (!v.active || v.cancelled) revert VoucherInactive();

        Campaign storage c = _campaigns[v.campaignId];
        if (c.frozen) revert CampaignFrozen();
        if (req.merchant == address(0)) revert ZeroAddress();
        if (!c.openMerchants && !approvedMerchant[v.campaignId][req.merchant]) {
            revert MerchantNotApproved();
        }
        if (req.amount == 0) revert InvalidAmount();
        if (req.amount > v.balance) revert InsufficientVoucherBalance();
        if (block.timestamp > req.deadline) revert BillExpired();
        bool inOrder = req.nonce != ANY_ORDER;
        if (inOrder && req.nonce != v.nonce) revert InvalidNonce();
        if (billSettled[req.voucherId][req.billId]) revert BillAlreadySettled();

        if (XLayerPQ.keyFingerprint(req.mlDsaPubKey) != v.mlDsaKeyHash) {
            revert InvalidMLDSASignature();
        }

        bytes32 digest = redeemDigest(
            req.voucherId,
            req.merchant,
            req.amount,
            req.billId,
            req.nonce,
            req.deadline
        );
        if (!XLayerPQ.verifyMLDSA65(req.mlDsaPubKey, req.mlDsaSig, digest)) {
            revert InvalidMLDSASignature();
        }

        billSettled[req.voucherId][req.billId] = true;
        if (inOrder) v.nonce += 1;
        v.balance -= req.amount;
        _settlePayout(c, req.voucherId, req.merchant, req.billId, req.amount, v.mlDsaKeyHash, false);
    }

    // ---- Bounded ML-DSA-65 Spending Passes ----

    function grantSpendingPass(
        bytes32 voucherId,
        bytes32 passKeyHash,
        address merchantLimit,
        uint256 maxAmount,
        uint32 maxUses,
        uint64 expiresAt,
        bytes calldata ownerMlDsaPubKey,
        bytes calldata ownerMlDsaSig
    ) external nonReentrant returns (bytes32 passId) {
        Voucher storage v = vouchers[voucherId];
        if (!v.active || v.cancelled) revert VoucherInactive();
        if (maxAmount == 0 || maxUses == 0) revert InvalidAmount();
        if (expiresAt <= block.timestamp) revert InvalidExpiry();
        if (XLayerPQ.keyFingerprint(ownerMlDsaPubKey) != v.mlDsaKeyHash) {
            revert InvalidMLDSASignature();
        }

        bytes32 digest = grantPassDigest(
            voucherId,
            passKeyHash,
            merchantLimit,
            maxAmount,
            maxUses,
            expiresAt,
            v.nonce
        );
        if (!XLayerPQ.verifyMLDSA65(ownerMlDsaPubKey, ownerMlDsaSig, digest)) {
            revert InvalidMLDSASignature();
        }

        v.nonce += 1;
        passId = computePassId(voucherId, passKeyHash);
        spendingPasses[passId] = SpendingPass({
            voucherId: voucherId,
            passKeyHash: passKeyHash,
            merchantLimit: merchantLimit,
            maxAmount: maxAmount,
            spent: 0,
            maxUses: maxUses,
            uses: 0,
            expiresAt: expiresAt,
            active: true
        });

        sbt.recordVerifiedTx(v.mlDsaKeyHash);
        emit SpendingPassGranted(voucherId, passId, passKeyHash, merchantLimit, maxAmount, maxUses, expiresAt);
    }

    function revokeSpendingPass(
        bytes32 voucherId,
        bytes32 passId,
        bytes calldata ownerMlDsaPubKey,
        bytes calldata ownerMlDsaSig
    ) external nonReentrant {
        Voucher storage v = vouchers[voucherId];
        if (!v.active || v.cancelled) revert VoucherInactive();
        SpendingPass storage sp = spendingPasses[passId];
        if (!sp.active || sp.voucherId != voucherId) revert PassInactive();
        if (XLayerPQ.keyFingerprint(ownerMlDsaPubKey) != v.mlDsaKeyHash) {
            revert InvalidMLDSASignature();
        }

        bytes32 digest = revokePassDigest(voucherId, passId, v.nonce);
        if (!XLayerPQ.verifyMLDSA65(ownerMlDsaPubKey, ownerMlDsaSig, digest)) {
            revert InvalidMLDSASignature();
        }

        v.nonce += 1;
        sp.active = false;
        emit SpendingPassRevoked(voucherId, passId);
    }

    function redeemWithPass(
        bytes32 passId,
        address merchant,
        uint256 amount,
        bytes32 billId,
        uint64 deadline,
        bytes calldata passMlDsaPubKey,
        bytes calldata passMlDsaSig
    ) external nonReentrant {
        SpendingPass storage sp = spendingPasses[passId];
        if (!sp.active) revert PassInactive();
        if (block.timestamp > sp.expiresAt) revert PassExpired();
        if (sp.merchantLimit != address(0) && sp.merchantLimit != merchant) {
            revert PassMerchantMismatch();
        }
        if (amount == 0) revert InvalidAmount();
        if (sp.spent + amount > sp.maxAmount || sp.uses + 1 > sp.maxUses) {
            revert PassLimitExceeded();
        }

        Voucher storage v = vouchers[sp.voucherId];
        if (!v.active || v.cancelled) revert VoucherInactive();
        Campaign storage c = _campaigns[v.campaignId];
        if (c.frozen) revert CampaignFrozen();
        if (merchant == address(0)) revert ZeroAddress();
        if (!c.openMerchants && !approvedMerchant[v.campaignId][merchant]) {
            revert MerchantNotApproved();
        }
        if (amount > v.balance) revert InsufficientVoucherBalance();
        if (block.timestamp > deadline) revert BillExpired();
        if (billSettled[sp.voucherId][billId]) revert BillAlreadySettled();
        if (XLayerPQ.keyFingerprint(passMlDsaPubKey) != sp.passKeyHash) {
            revert InvalidMLDSASignature();
        }

        bytes32 digest = passRedeemDigest(passId, merchant, amount, billId, sp.uses, deadline);
        if (!XLayerPQ.verifyMLDSA65(passMlDsaPubKey, passMlDsaSig, digest)) {
            revert InvalidMLDSASignature();
        }

        billSettled[sp.voucherId][billId] = true;
        sp.spent += amount;
        sp.uses += 1;
        v.balance -= amount;

        _settlePayout(c, sp.voucherId, merchant, billId, amount, v.mlDsaKeyHash, true);
    }

    // ---- Tier 1 Operational Guardians (2-of-3 ML-DSA-65 via `...0100`) ----

    function guardianSetMerchant(
        uint256 campaignId,
        address merchant,
        bool approved,
        DualSigBundle calldata sigs
    ) external nonReentrant {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();
        if (merchant == address(0)) revert ZeroAddress();

        bytes32 actionHash = keccak256(abi.encodePacked("SET_MERCHANT", merchant, approved));
        _verifyMLDSAQuorum(c, actionHash, sigs);

        approvedMerchant[campaignId][merchant] = approved;
        emit MerchantStatusUpdated(campaignId, merchant, approved);
    }

    function guardianCancelVoucher(
        uint256 campaignId,
        bytes32 voucherId,
        DualSigBundle calldata sigs
    ) external nonReentrant {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();
        Voucher storage v = vouchers[voucherId];
        if (!v.active || v.cancelled || v.campaignId != campaignId) revert VoucherInactive();

        bytes32 actionHash = keccak256(abi.encodePacked("CANCEL_VOUCHER", voucherId));
        _verifyMLDSAQuorum(c, actionHash, sigs);

        uint256 remaining = v.balance;
        v.balance = 0;
        v.active = false;
        v.cancelled = true;
        c.totalHeldInVouchers -= remaining;
        c.unclaimedBalance += remaining;

        emit VoucherCancelled(campaignId, voucherId, remaining);
    }

    function guardianAdvanceRound(
        uint256 campaignId,
        bytes32 newMerkleRoot,
        DualSigBundle calldata sigs
    ) external nonReentrant {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();

        bytes32 actionHash = keccak256(abi.encodePacked("ADVANCE_ROUND", newMerkleRoot));
        _verifyMLDSAQuorum(c, actionHash, sigs);

        c.round += 1;
        c.merkleRoot = newMerkleRoot;
        emit RoundAdvanced(campaignId, c.round, newMerkleRoot);
    }

    // ---- Tier 2 Orthogonal Cold Circuit Breaker (2-of-3 SLH-DSA-SHA2-128s via `...0101`) ----

    function coldSetFrozen(
        uint256 campaignId,
        bool frozen,
        DualSigBundle calldata sigs
    ) external nonReentrant {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();

        bytes32 actionHash = keccak256(abi.encodePacked("COLD_SET_FROZEN", frozen));
        _verifySLHDSAQuorum(c, actionHash, sigs);

        c.frozen = frozen;
        emit CampaignFreezeChanged(campaignId, frozen, "SLH-DSA-SHA2-128s");
    }

    function coldRotateMlDsaGuardians(
        uint256 campaignId,
        bytes32[3] calldata newMlDsaGuardians,
        DualSigBundle calldata sigs
    ) external nonReentrant {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();
        _requireDistinctGuardians(newMlDsaGuardians);

        bytes32 actionHash = keccak256(
            abi.encodePacked("COLD_ROTATE_MLDSA", newMlDsaGuardians[0], newMlDsaGuardians[1], newMlDsaGuardians[2])
        );
        _verifySLHDSAQuorum(c, actionHash, sigs);

        c.mlDsaGuardians = newMlDsaGuardians;
        emit GuardiansRotated(campaignId, newMlDsaGuardians);
    }

    // ---- Exact Dust-Free Multi-Sponsor Pro-Rata Refunds ----

    /**
     * @notice Splits a finished campaign's unclaimed money between its sponsors. Anyone can call it.
     *         It can run again if guardians cancel a voucher later and its money returns to the pool.
     * @dev A sponsor that refuses its payment can't hold up the others: its share is kept in
     *      `refundOwed` for it to collect. Held shares count as refunded in the campaign's books.
     */
    function refundExpired(uint256 campaignId) external nonReentrant {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert CampaignNotFound();
        if (block.timestamp < c.expiresAt) revert CampaignNotExpired();

        uint256 pool = c.unclaimedBalance;
        if (pool == 0) {
            if (c.refunded) revert CampaignAlreadyRefunded();
            revert NothingToRefund();
        }

        c.unclaimedBalance = 0;
        c.totalRefunded += pool;
        c.refunded = true;

        address[] storage sponsors = _campaignSponsors[campaignId];
        uint256 count = sponsors.length;
        uint256 totalFunded = c.totalFunded;
        uint256 distributed = 0;

        for (uint256 i = 0; i < count; ) {
            address sponsor = sponsors[i];
            uint256 share;
            if (i == count - 1) {
                share = pool - distributed; // Zero wei dust ever stranded
            } else {
                share = (pool * sponsorContribution[campaignId][sponsor]) / totalFunded;
                distributed += share;
            }
            if (share > 0) {
                if (_tryPayout(c.asset, sponsor, share, REFUND_CALL_GAS)) {
                    emit SponsorRefundPaid(campaignId, sponsor, share);
                } else {
                    refundOwed[c.asset][sponsor] += share;
                    emit SponsorRefundHeld(campaignId, sponsor, share);
                }
            }
            unchecked {
                ++i;
            }
        }

        emit CampaignRefunded(campaignId, pool, count);
    }

    /// @notice Collects refunds that couldn't be delivered to the caller, to any address it picks.
    function withdrawRefund(address asset, address to) external nonReentrant returns (uint256 amount) {
        if (to == address(0)) revert ZeroAddress();
        amount = refundOwed[asset][msg.sender];
        if (amount == 0) revert NothingToRefund();
        refundOwed[asset][msg.sender] = 0;
        _payoutAsset(asset, to, amount);
        emit HeldRefundWithdrawn(asset, msg.sender, to, amount);
    }

    // ---- Internal Helpers ----

    function _settlePayout(
        Campaign storage c,
        bytes32 voucherId,
        address merchant,
        bytes32 billId,
        uint256 grossAmount,
        bytes32 voucherKeyHash,
        bool viaPass
    ) internal {
        uint256 fee = (grossAmount * feeBps) / BPS_DENOMINATOR;
        uint256 merchantNet = grossAmount - fee;

        c.totalHeldInVouchers -= grossAmount;
        c.totalPaidToMerchants += merchantNet;
        c.totalFeesCollected += fee;
        c.redemptionCount += 1;

        _payoutAsset(c.asset, merchant, merchantNet);
        if (fee > 0) {
            _payoutAsset(c.asset, feeTreasury, fee);
        }

        sbt.recordVerifiedTx(voucherKeyHash);

        emit VoucherRedeemed(c.id, voucherId, merchant, billId, grossAmount, merchantNet, fee, viaPass);
    }

    function _verifyMLDSAQuorum(
        Campaign storage c,
        bytes32 actionHash,
        DualSigBundle calldata sigs
    ) internal {
        bytes32 hA = XLayerPQ.keyFingerprint(sigs.pkA);
        bytes32 hB = XLayerPQ.keyFingerprint(sigs.pkB);
        if (hA == hB) revert DuplicateGuardianSigner();
        if (!_isGuardian(c.mlDsaGuardians, hA) || !_isGuardian(c.mlDsaGuardians, hB)) {
            revert UnauthorizedGuardian();
        }

        bytes32 digest = guardianActionDigest(c.id, c.guardianNonce, actionHash);
        if (!XLayerPQ.verifyMLDSA65(sigs.pkA, sigs.sigA, digest)) revert InvalidMLDSASignature();
        if (!XLayerPQ.verifyMLDSA65(sigs.pkB, sigs.sigB, digest)) revert InvalidMLDSASignature();

        c.guardianNonce += 1;
    }

    function _verifySLHDSAQuorum(
        Campaign storage c,
        bytes32 actionHash,
        DualSigBundle calldata sigs
    ) internal {
        bytes32 hA = XLayerPQ.keyFingerprint(sigs.pkA);
        bytes32 hB = XLayerPQ.keyFingerprint(sigs.pkB);
        if (hA == hB) revert DuplicateGuardianSigner();
        if (!_isGuardian(c.slhDsaColdGuardians, hA) || !_isGuardian(c.slhDsaColdGuardians, hB)) {
            revert UnauthorizedGuardian();
        }

        bytes32 digest = guardianActionDigest(c.id, c.guardianNonce, actionHash);
        if (!XLayerPQ.verifySLHDSA128s(sigs.pkA, digest, sigs.sigA)) revert InvalidSLHDSASignature();
        if (!XLayerPQ.verifySLHDSA128s(sigs.pkB, digest, sigs.sigB)) revert InvalidSLHDSASignature();

        c.guardianNonce += 1;
    }

    function _isGuardian(bytes32[3] storage list, bytes32 keyHash) internal view returns (bool) {
        return keyHash != bytes32(0) && (list[0] == keyHash || list[1] == keyHash || list[2] == keyHash);
    }

    function _requireDistinctGuardians(bytes32[3] calldata g) internal pure {
        if (g[0] == bytes32(0) || g[1] == bytes32(0) || g[2] == bytes32(0)) revert DuplicateGuardian();
        if (g[0] == g[1] || g[0] == g[2] || g[1] == g[2]) revert DuplicateGuardian();
    }

    function _recordSponsorFunding(Campaign storage c, address sponsor, uint256 amount) internal {
        if (sponsorContribution[c.id][sponsor] == 0) {
            if (_campaignSponsors[c.id].length >= MAX_SPONSORS) revert TooManySponsors();
            _campaignSponsors[c.id].push(sponsor);
        }
        sponsorContribution[c.id][sponsor] += amount;
        c.totalFunded += amount;
        c.unclaimedBalance += amount;
    }

    /// @dev Returns what actually arrived, so a token that takes a fee can't leave a pool short.
    function _collectFunds(address asset, address from, uint256 amount) internal returns (uint256) {
        if (asset == address(0)) {
            if (msg.value != amount) revert UnexpectedMsgValue();
            return msg.value;
        }
        if (msg.value != 0) revert UnexpectedMsgValue();
        if (amount == 0) return 0;

        uint256 before = _tokenBalance(asset);
        // transferFrom(address,address,uint256)
        if (!_callToken(asset, abi.encodeWithSelector(0x23b872dd, from, address(this), amount))) {
            revert TokenTransferFailed();
        }
        uint256 afterwards = _tokenBalance(asset);
        if (afterwards <= before) revert TokenTransferFailed();
        return afterwards - before;
    }

    function _payoutAsset(address asset, address to, uint256 amount) internal {
        if (_tryPayout(asset, to, amount, gasleft())) return;
        if (asset == address(0)) revert NativeTransferFailed();
        revert TokenTransferFailed();
    }

    /// @dev `nativeGas` limits what an OKB recipient can spend. Tokens don't call the recipient.
    function _tryPayout(address asset, address to, uint256 amount, uint256 nativeGas) internal returns (bool ok) {
        if (asset != address(0)) {
            // transfer(address,uint256)
            return _callToken(asset, abi.encodeWithSelector(0xa9059cbb, to, amount));
        }
        assembly ("memory-safe") {
            // Ignores any returned data, so a recipient can't make the vault pay to copy it.
            ok := call(nativeGas, to, amount, 0, 0, 0, 0)
        }
    }

    /// @dev Some tokens return nothing and some return false, so both answers are handled.
    function _callToken(address asset, bytes memory data) private returns (bool) {
        if (asset.code.length == 0) return false;
        (bool ok, bytes memory ret) = asset.call(data);
        if (!ok) return false;
        return ret.length == 0 || (ret.length >= 32 && abi.decode(ret, (uint256)) == 1);
    }

    function _tokenBalance(address asset) private view returns (uint256) {
        // balanceOf(address)
        (bool ok, bytes memory ret) = asset.staticcall(abi.encodeWithSelector(0x70a08231, address(this)));
        if (!ok || ret.length < 32) revert NotAToken();
        return abi.decode(ret, (uint256));
    }
}
