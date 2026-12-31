import { solidityPackedKeccak256 } from "ethers";
import { XLAYER_MAINNET } from "./xlayer.js";

export const SIGIL_VAULT_ABI = [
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
  "function fundCampaign(uint256 campaignId, uint256 amount) payable",
  "function claimVoucher(uint256 campaignId, bytes32 nullifier, bytes32[] merkleProof, string accessCode, address owner, bytes mlDsaPubKey, bytes mlDsaSig) returns (bytes32)",
  "function redeemVoucher(tuple(bytes32 voucherId, address merchant, uint256 amount, bytes32 billId, uint64 nonce, uint64 deadline, bytes mlDsaPubKey, bytes mlDsaSig) req)",
  "function batchRedeemVouchers(tuple(bytes32 voucherId, address merchant, uint256 amount, bytes32 billId, uint64 nonce, uint64 deadline, bytes mlDsaPubKey, bytes mlDsaSig)[] reqs)",
  "function grantSpendingPass(bytes32 voucherId, bytes32 passKeyHash, address merchantLimit, uint256 maxAmount, uint32 maxUses, uint64 expiresAt, bytes ownerMlDsaPubKey, bytes ownerMlDsaSig) returns (bytes32)",
  "function revokeSpendingPass(bytes32 voucherId, bytes32 passId, bytes ownerMlDsaPubKey, bytes ownerMlDsaSig)",
  "function redeemWithPass(bytes32 passId, address merchant, uint256 amount, bytes32 billId, uint64 deadline, bytes passMlDsaPubKey, bytes passMlDsaSig)",
  "function guardianSetMerchant(uint256 campaignId, address merchant, bool approved, tuple(bytes pkA, bytes sigA, bytes pkB, bytes sigB) sigs)",
  "function coldSetFrozen(uint256 campaignId, bool frozen, tuple(bytes pkA, bytes sigA, bytes pkB, bytes sigB) sigs)",
  "function refundExpired(uint256 campaignId)",
];

export const SIGIL_SBT_ABI = [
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
