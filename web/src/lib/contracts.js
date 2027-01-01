import { solidityPackedKeccak256 } from "ethers";
import { XLAYER_MAINNET } from "./xlayer.js";

/** Nonce for a bill that can settle in any order. Needs version 2 of the vault. */
export const ANY_ORDER = "18446744073709551615";

export const SIGIL_VAULT_ABI = [
  "function VERSION() view returns (uint256)",
  "function feeBps() view returns (uint16)",
  "function feeTreasury() view returns (address)",
  "function sbt() view returns (address)",
  "function nextCampaignId() view returns (uint256)",
  "function getCampaign(uint256 campaignId) view returns (tuple(uint256 id, address creator, address asset, uint256 voucherAmount, uint64 expiresAt, uint32 round, bool openMerchants, bool frozen, bool refunded, bytes32 merkleRoot, bytes32 accessCodeHash, bytes32[3] mlDsaGuardians, bytes32[3] slhDsaColdGuardians, uint64 guardianNonce, uint256 totalFunded, uint256 unclaimedBalance, uint256 totalHeldInVouchers, uint256 totalPaidToMerchants, uint256 totalFeesCollected, uint256 totalRefunded, uint32 claimCount, uint32 redemptionCount, string title))",
  "function getCampaignSponsors(uint256 campaignId) view returns (address[])",
  "function sponsorContribution(uint256 campaignId, address sponsor) view returns (uint256)",
  "function approvedMerchant(uint256 campaignId, address merchant) view returns (bool)",
  "function checkAccountingInvariant(uint256 campaignId) view returns (bool ok, uint256 lhs, uint256 rhs)",
  "function vouchers(bytes32 voucherId) view returns (uint256 campaignId, bytes32 mlDsaKeyHash, address owner, uint256 balance, uint64 nonce, bool active, bool cancelled)",
  "function spendingPasses(bytes32 passId) view returns (bytes32 voucherId, bytes32 passKeyHash, address merchantLimit, uint256 maxAmount, uint256 spent, uint32 maxUses, uint32 uses, uint64 expiresAt, bool active)",
  "function verifyMLDSA65Direct(bytes pk, bytes sig, bytes32 digest) view returns (bool)",
  "function verifySLHDSADirect(bytes pk, bytes32 digest, bytes sig) view returns (bool)",
  "function createCampaign(tuple(string title, address asset, uint256 voucherAmount, uint64 expiresAt, bool openMerchants, bytes32 merkleRoot, bytes32 accessCodeHash, bytes32[3] mlDsaGuardians, bytes32[3] slhDsaColdGuardians, address[] initialMerchants, uint256 initialFunding) p) payable returns (uint256)",
  "function createCampaignAs(uint256 expectedId, tuple(string title, address asset, uint256 voucherAmount, uint64 expiresAt, bool openMerchants, bytes32 merkleRoot, bytes32 accessCodeHash, bytes32[3] mlDsaGuardians, bytes32[3] slhDsaColdGuardians, address[] initialMerchants, uint256 initialFunding) p) payable returns (uint256)",
  "function fundCampaign(uint256 campaignId, uint256 amount) payable",
  "function claimVoucher(uint256 campaignId, bytes32 nullifier, bytes32[] merkleProof, string accessCode, address owner, bytes mlDsaPubKey, bytes mlDsaSig) returns (bytes32)",
  "function claimAmount(uint256 campaignId, bytes32 nullifier, bytes32[] merkleProof, uint256 amount, address owner, bytes mlDsaPubKey, bytes mlDsaSig) returns (bytes32)",
  "function recoverVouchers(bytes32 oldKeyHash, uint256[] campaignIds) returns (uint256[] moved)",
  "function vouchersOfKey(bytes32 mlDsaKeyHash, uint256 firstId, uint256 count) view returns (tuple(uint256 campaignId, bytes32 mlDsaKeyHash, address owner, uint256 balance, uint64 nonce, bool active, bool cancelled)[])",
  "function billSettled(bytes32 billId) view returns (bool)",
  "function billSettled(bytes32 voucherId, bytes32 billId) view returns (bool)",
  "function refundOwed(address asset, address sponsor) view returns (uint256)",
  "function withdrawRefund(address asset, address to) returns (uint256)",
  "function settleBills(tuple(bytes32 voucherId, address merchant, uint256 amount, bytes32 billId, uint64 nonce, uint64 deadline, bytes mlDsaPubKey, bytes mlDsaSig)[] reqs) returns (bool[])",
  "function redeemVoucher(tuple(bytes32 voucherId, address merchant, uint256 amount, bytes32 billId, uint64 nonce, uint64 deadline, bytes mlDsaPubKey, bytes mlDsaSig) req)",
  "function batchRedeemVouchers(tuple(bytes32 voucherId, address merchant, uint256 amount, bytes32 billId, uint64 nonce, uint64 deadline, bytes mlDsaPubKey, bytes mlDsaSig)[] reqs)",
  "function grantSpendingPass(bytes32 voucherId, bytes32 passKeyHash, address merchantLimit, uint256 maxAmount, uint32 maxUses, uint64 expiresAt, bytes ownerMlDsaPubKey, bytes ownerMlDsaSig) returns (bytes32)",
  "function revokeSpendingPass(bytes32 voucherId, bytes32 passId, bytes ownerMlDsaPubKey, bytes ownerMlDsaSig)",
  "function redeemWithPass(bytes32 passId, address merchant, uint256 amount, bytes32 billId, uint64 deadline, bytes passMlDsaPubKey, bytes passMlDsaSig)",
  "function guardianSetMerchant(uint256 campaignId, address merchant, bool approved, tuple(bytes pkA, bytes sigA, bytes pkB, bytes sigB) sigs)",
  "function guardianCancelVoucher(uint256 campaignId, bytes32 voucherId, tuple(bytes pkA, bytes sigA, bytes pkB, bytes sigB) sigs)",
  "function coldRotateMlDsaGuardians(uint256 campaignId, bytes32[3] newMlDsaGuardians, tuple(bytes pkA, bytes sigA, bytes pkB, bytes sigB) sigs)",
  "function coldSetFrozen(uint256 campaignId, bool frozen, tuple(bytes pkA, bytes sigA, bytes pkB, bytes sigB) sigs)",
  "function guardianAdvanceRound(uint256 campaignId, bytes32 newMerkleRoot, tuple(bytes pkA, bytes sigA, bytes pkB, bytes sigB) sigs)",
  "function nullifierUsed(uint256 campaignId, bytes32 nullifier) view returns (bool)",
  "function refundExpired(uint256 campaignId)",
  "event CampaignCreated(uint256 indexed campaignId, address indexed creator, address indexed asset, uint256 voucherAmount, uint256 initialFunding, uint64 expiresAt, bytes32 merkleRoot, string title)",
  "event VoucherClaimed(uint256 indexed campaignId, bytes32 indexed voucherId, bytes32 indexed mlDsaKeyHash, address owner, uint256 amount, uint32 round)",
  "event BillSkipped(bytes32 indexed voucherId, bytes32 indexed billId, bytes4 reason)",
  "event VoucherRecovered(uint256 indexed campaignId, bytes32 indexed fromVoucherId, bytes32 indexed toVoucherId, uint256 amount)",
  "event VoucherRedeemed(uint256 indexed campaignId, bytes32 indexed voucherId, address indexed merchant, bytes32 billId, uint256 grossAmount, uint256 merchantNet, uint256 protocolFee, bool viaSpendingPass)",
  "error Reentrancy()",
  "error InvalidFee()",
  "error ZeroAddress()",
  "error InvalidAmount()",
  "error InvalidExpiry()",
  "error DuplicateGuardian()",
  "error CampaignNotFound()",
  "error CampaignFrozen()",
  "error CampaignExpired()",
  "error CampaignNotExpired()",
  "error CampaignAlreadyRefunded()",
  "error NothingToRefund()",
  "error InvalidMerkleProof()",
  "error InvalidAccessCode()",
  "error NullifierAlreadyUsed()",
  "error InsufficientPoolBalance()",
  "error InvalidMLDSASignature()",
  "error InvalidSLHDSASignature()",
  "error UnauthorizedGuardian()",
  "error DuplicateGuardianSigner()",
  "error VoucherInactive()",
  "error MerchantNotApproved()",
  "error BillAlreadySettled()",
  "error BillExpired()",
  "error InvalidNonce()",
  "error InsufficientVoucherBalance()",
  "error PassInactive()",
  "error PassExpired()",
  "error PassLimitExceeded()",
  "error PassMerchantMismatch()",
  "error TokenTransferFailed()",
  "error NativeTransferFailed()",
  "error UnexpectedMsgValue()",
  "error NotAToken()",
  "error TooManySponsors()",
  "error CampaignNumberTaken()",
  "error NotEnoughGas()",
  "error OnlySelf()",
  "error KeyNotReplaced()",
];

export const SIGIL_SBT_ABI = [
  "event PassMinted(uint256 indexed tokenId, address indexed owner, bytes32 indexed mlDsaKeyHash, uint8 tier)",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function totalSupply() view returns (uint256)",
  "function hasPass(address account) view returns (bool)",
  "function tokenOfOwner(address owner) view returns (uint256)",
  "function tokenOfKeyHash(bytes32 keyHash) view returns (uint256)",
  "function locked(uint256 tokenId) view returns (bool)",
  "function passData(uint256 tokenId) view returns (bytes32 mlDsaKeyHash, uint64 mintedAt, uint32 verifiedTxCount, uint8 tier)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function mintDigest(address recipient, bytes32 mlDsaKeyHash) view returns (bytes32)",
  "function mintWithProof(address recipient, bytes mlDsaPubKey, bytes mlDsaSig) returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function passNonce(uint256 tokenId) view returns (uint64)",
  "function recoveryHashOf(uint256 tokenId) view returns (bytes32)",
  "function retiredKey(bytes32 keyHash) view returns (bool)",
  "function currentKey(bytes32 keyHash) view returns (bytes32)",
  "function returnPass() returns (uint256)",
  "function linkWallet(address newOwner, bytes mlDsaPubKey, bytes mlDsaSig) returns (uint256)",
  "function setRecoveryKey(bytes32 slhDsaRecoveryHash, bytes mlDsaPubKey, bytes mlDsaSig) returns (uint256)",
  "function rotateKeyWithSLHDSA(uint256 tokenId, bytes32 nextRecoveryHash, bytes newMlDsaPubKey, bytes newMlDsaSig, bytes slhDsaPubKey, bytes slhDsaSig)",
  "error SoulboundTransferBlocked()",
  "error AlreadyHasPass()",
  "error KeyAlreadyBound()",
  "error InvalidMLDSAProof()",
  "error Unauthorized()",
  "error TokenDoesNotExist()",
  "error VaultAlreadySet()",
  "error ZeroAddress()",
  "error ZeroRecoveryHash()",
  "error RecoveryAlreadySet()",
  "error NoRecoveryKey()",
  "error WrongRecoveryKey()",
  "error InvalidSLHDSAProof()",
  "error KeyRetired()",
  "error SelfLinkOnly()",
];

// ---- Exact Client-Side Domain-Separated Digest Builders (Mirroring Solidity Byte-for-Byte) ----

export function computeVoucherId(campaignId, mlDsaKeyHash) {
  return solidityPackedKeccak256(
    ["string", "uint256", "bytes32"],
    ["SIGIL_VOUCHER_V1", BigInt(campaignId), mlDsaKeyHash]
  );
}

export function computeOpenDropNullifier(campaignId, round, mlDsaKeyHash) {
  return solidityPackedKeccak256(
    ["string", "uint256", "uint32", "bytes32"],
    ["SIGIL_OPEN_DROP", BigInt(campaignId), Number(round), mlDsaKeyHash]
  );
}

export function computeClaimDigest({
  chainId = XLAYER_MAINNET.chainId,
  vaultAddress,
  campaignId,
  round,
  nullifier,
  mlDsaKeyHash,
  owner,
}) {
  return solidityPackedKeccak256(
    ["string", "uint256", "address", "uint256", "uint32", "bytes32", "bytes32", "address"],
    [
      "SIGIL_CLAIM_V1",
      BigInt(chainId),
      vaultAddress,
      BigInt(campaignId),
      Number(round),
      nullifier,
      mlDsaKeyHash,
      owner,
    ]
  );
}

export function computeRedeemDigest({
  chainId = XLAYER_MAINNET.chainId,
  vaultAddress,
  voucherId,
  merchant,
  amount,
  billId,
  nonce,
  deadline,
}) {
  return solidityPackedKeccak256(
    ["string", "uint256", "address", "bytes32", "address", "uint256", "bytes32", "uint64", "uint64"],
    [
      "SIGIL_REDEEM_V1",
      BigInt(chainId),
      vaultAddress,
      voucherId,
      merchant,
      BigInt(amount),
      billId,
      BigInt(nonce),
      BigInt(deadline),
    ]
  );
}

export function computeSbtMintDigest({
  chainId = XLAYER_MAINNET.chainId,
  sbtAddress,
  recipient,
  mlDsaKeyHash,
}) {
  return solidityPackedKeccak256(
    ["string", "uint256", "address", "address", "bytes32"],
    ["SIGILPASS_MINT_V1", BigInt(chainId), sbtAddress, recipient, mlDsaKeyHash]
  );
}

export function computeGuardianDigest({
  chainId = XLAYER_MAINNET.chainId,
  vaultAddress,
  campaignId,
  nonce,
  actionHash,
}) {
  return solidityPackedKeccak256(
    ["string", "uint256", "address", "uint256", "uint64", "bytes32"],
    ["SIGIL_GUARDIAN_V1", BigInt(chainId), vaultAddress, BigInt(campaignId), BigInt(nonce), actionHash]
  );
}

export function computePassId(voucherId, passKeyHash) {
  return solidityPackedKeccak256(["string", "bytes32", "bytes32"], ["SIGIL_PASS_V1", voucherId, passKeyHash]);
}

export function computeGrantPassDigest({
  chainId = XLAYER_MAINNET.chainId,
  vaultAddress,
  voucherId,
  passKeyHash,
  merchantLimit,
  maxAmount,
  maxUses,
  expiresAt,
  nonce,
}) {
  return solidityPackedKeccak256(
    ["string", "uint256", "address", "bytes32", "bytes32", "address", "uint256", "uint32", "uint64", "uint64"],
    ["SIGIL_GRANT_PASS_V1", chainId, vaultAddress, voucherId, passKeyHash, merchantLimit, maxAmount, maxUses, expiresAt, nonce]
  );
}

export function computeRevokePassDigest({ chainId = XLAYER_MAINNET.chainId, vaultAddress, voucherId, passId, nonce }) {
  return solidityPackedKeccak256(
    ["string", "uint256", "address", "bytes32", "bytes32", "uint64"],
    ["SIGIL_REVOKE_PASS_V1", chainId, vaultAddress, voucherId, passId, nonce]
  );
}

export function computePassRedeemDigest({
  chainId = XLAYER_MAINNET.chainId,
  vaultAddress,
  passId,
  merchant,
  amount,
  billId,
  uses,
  deadline,
}) {
  return solidityPackedKeccak256(
    ["string", "uint256", "address", "bytes32", "address", "uint256", "bytes32", "uint32", "uint64"],
    ["SIGIL_PASS_REDEEM_V1", chainId, vaultAddress, passId, merchant, amount, billId, uses, deadline]
  );
}

export function computeLinkWalletDigest({
  chainId = XLAYER_MAINNET.chainId,
  sbtAddress,
  tokenId,
  mlDsaKeyHash,
  newOwner,
  nonce,
}) {
  return solidityPackedKeccak256(
    ["string", "uint256", "address", "uint256", "bytes32", "address", "uint64"],
    ["SIGILPASS_LINK_WALLET_V1", chainId, sbtAddress, tokenId, mlDsaKeyHash, newOwner, nonce]
  );
}

export function computeSetRecoveryDigest({
  chainId = XLAYER_MAINNET.chainId,
  sbtAddress,
  tokenId,
  mlDsaKeyHash,
  recoveryHash,
  nonce,
}) {
  return solidityPackedKeccak256(
    ["string", "uint256", "address", "uint256", "bytes32", "bytes32", "uint64"],
    ["SIGILPASS_SET_RECOVERY_V1", chainId, sbtAddress, tokenId, mlDsaKeyHash, recoveryHash, nonce]
  );
}

/** `mlDsaKeyHash` is the key being replaced. */
export function computeRotateKeyDigest({
  chainId = XLAYER_MAINNET.chainId,
  sbtAddress,
  tokenId,
  mlDsaKeyHash,
  newKeyHash,
  nextRecoveryHash,
  nonce,
}) {
  return solidityPackedKeccak256(
    ["string", "uint256", "address", "uint256", "bytes32", "bytes32", "bytes32", "uint64"],
    ["SIGILPASS_ROTATE_KEY_V1", chainId, sbtAddress, tokenId, mlDsaKeyHash, newKeyHash, nextRecoveryHash, nonce]
  );
}
