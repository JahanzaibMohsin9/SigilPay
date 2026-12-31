/**
 * End-to-end X Layer Mainnet (Chain ID 196) live proof runner.
 * Requires DEPLOYER_PRIVATE_KEY (funded with ~0.15-0.3 OKB on X Layer) and deployed
 * VITE_SIGIL_VAULT_ADDRESS / VITE_SIGIL_SBT_ADDRESS in .env.
 *
 * Executes real mainnet transactions proving:
 *  1. Campaign creation (native OKB public PQ drop + dual-PQ 2-of-3 guardian fingerprints)
 *  2. Live ML-DSA-65 voucher claim (verified by X Layer ...0100) + auto-mint SigilPass ERC-5192 SBT
 *  3. Merchant bill redemption (99.50% net to merchant, 0.50% commercial fee to treasury)
 *  4. Orthogonal 2-of-3 SLH-DSA-SHA2-128s cold emergency freeze & unfreeze (verified by ...0101)
 *  5. Saves all verifiable OKLink tx hashes to deployment.mainnet.json
 */
import fs from "node:fs";
import path from "node:path";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import {
  JsonRpcProvider,
  Wallet,
  Contract,
  keccak256,
  solidityPackedKeccak256,
  toUtf8Bytes,
  getBytes,
  hexlify,
  parseEther,
} from "ethers";

const RPC_URL = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
const PRIVATE_KEY = process.env.DEPLOYER_PRIVATE_KEY;
const VAULT_ADDRESS = process.env.VITE_SIGIL_VAULT_ADDRESS;
const SBT_ADDRESS = process.env.VITE_SIGIL_SBT_ADDRESS;

if (!PRIVATE_KEY || !VAULT_ADDRESS || !SBT_ADDRESS) {
  console.error("Set DEPLOYER_PRIVATE_KEY, VITE_SIGIL_VAULT_ADDRESS, and VITE_SIGIL_SBT_ADDRESS in .env first.");
  process.exit(1);
}

const VAULT_ABI = [
  "function createCampaign(tuple(string title, address asset, uint256 voucherAmount, uint64 expiresAt, bool openMerchants, bytes32 merkleRoot, bytes32 accessCodeHash, bytes32[3] mlDsaGuardians, bytes32[3] slhDsaColdGuardians, address[] initialMerchants, uint256 initialFunding) p) payable returns (uint256)",
  "function nextCampaignId() view returns (uint256)",
  "function claimDigest(uint256 campaignId, uint32 round, bytes32 nullifier, bytes32 mlDsaKeyHash, address owner) view returns (bytes32)",
  "function claimVoucher(uint256 campaignId, bytes32 nullifier, bytes32[] merkleProof, string accessCode, address owner, bytes mlDsaPubKey, bytes mlDsaSig) returns (bytes32)",
  "function computeVoucherId(uint256 campaignId, bytes32 mlDsaKeyHash) pure returns (bytes32)",
  "function redeemDigest(bytes32 voucherId, address merchant, uint256 amount, bytes32 billId, uint64 nonce, uint64 deadline) view returns (bytes32)",
  "function redeemVoucher(tuple(bytes32 voucherId, address merchant, uint256 amount, bytes32 billId, uint64 nonce, uint64 deadline, bytes mlDsaPubKey, bytes mlDsaSig) req)",
  "function guardianActionDigest(uint256 campaignId, uint64 nonce, bytes32 actionHash) view returns (bytes32)",
  "function coldSetFrozen(uint256 campaignId, bool frozen, tuple(bytes pkA, bytes sigA, bytes pkB, bytes sigB) sigs)",
  "function checkAccountingInvariant(uint256 campaignId) view returns (bool ok, uint256 lhs, uint256 rhs)",
];

async function main() {
  const provider = new JsonRpcProvider(RPC_URL);
  const signer = new Wallet(PRIVATE_KEY, provider);
  const vault = new Contract(VAULT_ADDRESS, VAULT_ABI, signer);

  console.log("Running live X Layer Mainnet proof run with deployer:", signer.address);

  // Generate fresh 3 ML-DSA-65 + 3 SLH-DSA-SHA2-128s guardians
  const mlGuardians = [ml_dsa65.keygen(), ml_dsa65.keygen(), ml_dsa65.keygen()];
  const slhGuardians = [slh_dsa_sha2_128s.keygen(), slh_dsa_sha2_128s.keygen(), slh_dsa_sha2_128s.keygen()];

  const mlHashes = mlGuardians.map((g) => keccak256(g.publicKey));
  const slhHashes = slhGuardians.map((g) => keccak256(g.publicKey));

  const funding = parseEther("0.02");
  const voucherAmt = parseEther("0.002");
  const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 14 * 86400);
  const accessCode = "XLAYERPQ";

  const createTx = await vault.createCampaign(
    {
      title: "SigilPay X Layer Post-Quantum Live Drop",
      asset: "0x0000000000000000000000000000000000000000",
      voucherAmount: voucherAmt,
      expiresAt,
      openMerchants: true,
      merkleRoot: "0x" + "00".repeat(32),
      accessCodeHash: keccak256(toUtf8Bytes(accessCode)),
      mlDsaGuardians: mlHashes,
      slhDsaColdGuardians: slhHashes,
      initialMerchants: [signer.address],
      initialFunding: funding,
    },
    { value: funding }
  );
  const createRcpt = await createTx.wait();
  const campaignId = (await vault.nextCampaignId()) - 1n;
  console.log(`1. Campaign #${campaignId} created: ${createRcpt.hash}`);

  // 2. Claim voucher with real ML-DSA-65 key + auto-mint ERC-5192 SigilPass SBT
  const userMl = ml_dsa65.keygen();
  const userKeyHash = keccak256(userMl.publicKey);
  const nullifier = solidityPackedKeccak256(
    ["string", "uint256", "uint32", "bytes32"],
    ["SIGIL_OPEN_DROP", campaignId, 1, userKeyHash]
  );
  const cDigest = await vault.claimDigest(campaignId, 1, nullifier, userKeyHash, signer.address);
  const cSig = ml_dsa65.sign(getBytes(cDigest), userMl.secretKey);
  const claimTx = await vault.claimVoucher(
    campaignId,
    nullifier,
    [],
    accessCode,
    signer.address,
    hexlify(userMl.publicKey),
    hexlify(cSig)
  );
  const claimRcpt = await claimTx.wait();
  const voucherId = await vault.computeVoucherId(campaignId, userKeyHash);
  console.log(`2. ML-DSA-65 claim + SigilPass SBT mint: ${claimRcpt.hash}`);

  // 3. Merchant checkout with ML-DSA-65 signature (0.001 OKB => 99.5% merchant, 0.5% fee)
  const billId = keccak256(toUtf8Bytes(`LIVE_BILL_${Date.now()}`));
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const spendAmt = parseEther("0.001");
  const rDigest = await vault.redeemDigest(voucherId, signer.address, spendAmt, billId, 0, deadline);
  const rSig = ml_dsa65.sign(getBytes(rDigest), userMl.secretKey);
  const redeemTx = await vault.redeemVoucher({
    voucherId,
    merchant: signer.address,
    amount: spendAmt,
    billId,
    nonce: 0,
    deadline,
    mlDsaPubKey: hexlify(userMl.publicKey),
    mlDsaSig: hexlify(rSig),
  });
  const redeemRcpt = await redeemTx.wait();
  console.log(`3. ML-DSA-65 merchant settlement (0.5% fee): ${redeemRcpt.hash}`);

  // 4. Orthogonal 2-of-3 SLH-DSA-SHA2-128s cold emergency freeze & unfreeze
  const freezeAction = solidityPackedKeccak256(["string", "bool"], ["COLD_SET_FROZEN", true]);
  const freezeDigest = await vault.guardianActionDigest(campaignId, 0, freezeAction);
  const freezeTx = await vault.coldSetFrozen(campaignId, true, {
    pkA: hexlify(slhGuardians[0].publicKey),
    sigA: hexlify(slh_dsa_sha2_128s.sign(getBytes(freezeDigest), slhGuardians[0].secretKey)),
    pkB: hexlify(slhGuardians[1].publicKey),
    sigB: hexlify(slh_dsa_sha2_128s.sign(getBytes(freezeDigest), slhGuardians[1].secretKey)),
  });
  const freezeRcpt = await freezeTx.wait();
  console.log(`4a. SLH-DSA cold emergency freeze: ${freezeRcpt.hash}`);

  const unfreezeAction = solidityPackedKeccak256(["string", "bool"], ["COLD_SET_FROZEN", false]);
  const unfreezeDigest = await vault.guardianActionDigest(campaignId, 1, unfreezeAction);
  const unfreezeTx = await vault.coldSetFrozen(campaignId, false, {
    pkA: hexlify(slhGuardians[1].publicKey),
    sigA: hexlify(slh_dsa_sha2_128s.sign(getBytes(unfreezeDigest), slhGuardians[1].secretKey)),
    pkB: hexlify(slhGuardians[2].publicKey),
    sigB: hexlify(slh_dsa_sha2_128s.sign(getBytes(unfreezeDigest), slhGuardians[2].secretKey)),
  });
  const unfreezeRcpt = await unfreezeTx.wait();
  console.log(`4b. SLH-DSA cold unfreeze (re-opened for community claims): ${unfreezeRcpt.hash}`);

  const [invOk, lhs, rhs] = await vault.checkAccountingInvariant(campaignId);
  console.log(`5. Accounting invariant: ok=${invOk}, funded=${lhs}, accounted=${rhs}`);

  const manifest = {
    network: "X Layer Mainnet",
    chainId: 196,
    deployedAt: new Date().toISOString(),
    vaultAddress: VAULT_ADDRESS,
    sbtAddress: SBT_ADDRESS,
    demoCampaignId: Number(campaignId),
    demoAccessCode: accessCode,
    proofTransactions: {
      createCampaign: createRcpt.hash,
      claimAndMintSBT: claimRcpt.hash,
      merchantRedeem: redeemRcpt.hash,
      coldSLHDSAFreeze: freezeRcpt.hash,
      coldSLHDSAUnfreeze: unfreezeRcpt.hash,
    },
  };
  fs.writeFileSync(path.resolve("deployment.mainnet.json"), JSON.stringify(manifest, null, 2));
  console.log("\nSaved deployment.mainnet.json — run `npm run judge` to independently verify!");
}

main().catch((err) => {
  console.error("MAINNET PROOF RUN FAILED:", err);
  process.exit(1);
});
