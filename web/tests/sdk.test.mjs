import test from "node:test";
import assert from "node:assert/strict";
import { concat, getBytes, keccak256, solidityPackedKeccak256, toUtf8Bytes } from "ethers";
import { toXkoAddress, toEvmAddress } from "../src/lib/xlayer.js";
import {
  generateMLDSA65,
  signMLDSA65,
  verifyMLDSA65Local,
  encodeMLDSA65Calldata,
  generateSLHDSA128s,
  signSLHDSA128s,
  verifySLHDSA128sLocal,
  encodeSLHDSACalldata,
  PQ_CONSTANTS,
} from "../src/lib/pq.js";
import {
  buildMerkleTree,
  verifyMerkleProof,
  parseAndAuditRoster,
  computeCommercialFeeSplit,
  computeProRataRefunds,
} from "../src/lib/merkle.js";
import { exportIdentityBackup, importIdentityBackup } from "../src/lib/pq.js";
import { buildSigilPassSvg, parseClaimUrlParams } from "../src/lib/sbtSvg.js";
import { computeRedeemDigest } from "../src/lib/contracts.js";

test("XKO <-> EVM address conversion matches X Layer SDK spec", () => {
  const evm = "0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625";
  const xko = toXkoAddress(evm);
  assert.equal(xko, "XKO70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625");
  assert.equal(toEvmAddress(xko), evm);
  assert.equal(toEvmAddress(xko.toLowerCase()), evm);
});

test("ML-DSA-65 keygen, signing, tamper rejection, and 5293-byte calldata layout", () => {
  const kp = generateMLDSA65();
  assert.equal(kp.publicKey.length, PQ_CONSTANTS.ML_DSA_65_PK_LEN);

  const digest = keccak256(toUtf8Bytes("SigilPay::UnitTest::MLDSA65"));
  const { signature } = signMLDSA65(digest, kp.secretKey);
  assert.equal(signature.length, PQ_CONSTANTS.ML_DSA_65_SIG_LEN);
  assert.equal(verifyMLDSA65Local(kp.publicKey, signature, digest), true);

  // Flip 1 bit -> must reject
  const badSig = new Uint8Array(signature);
  badSig[10] ^= 0x01;
  assert.equal(verifyMLDSA65Local(kp.publicKey, badSig, digest), false);

  const calldataHex = encodeMLDSA65Calldata(kp.publicKey, signature, digest);
  assert.equal(getBytes(calldataHex).length, 1952 + 3309 + 32);
});

test("SLH-DSA-SHA2-128s keygen, signing, tamper rejection, and 7920-byte calldata layout", () => {
  const kp = generateSLHDSA128s();
  assert.equal(kp.publicKey.length, PQ_CONSTANTS.SLH_DSA_PK_LEN);

  const digest = keccak256(toUtf8Bytes("SigilPay::UnitTest::SLHDSA"));
  const { signature } = signSLHDSA128s(digest, kp.secretKey);
  assert.equal(signature.length, PQ_CONSTANTS.SLH_DSA_SIG_LEN);
  assert.equal(verifySLHDSA128sLocal(kp.publicKey, digest, signature), true);

  const badSig = new Uint8Array(signature);
  badSig[0] ^= 0x80;
  assert.equal(verifySLHDSA128sLocal(kp.publicKey, digest, badSig), false);

  const calldataHex = encodeSLHDSACalldata(kp.publicKey, digest, signature);
  assert.equal(getBytes(calldataHex).length, 32 + 32 + 7856);
});

test("Sorted-pair Merkle tree verifies every leaf and rejects forged proofs", () => {
  const leaves = Array.from({ length: 11 }, (_, i) => keccak256(toUtf8Bytes(`leaf-${i}`)));
  const tree = buildMerkleTree(leaves);
  for (let i = 0; i < leaves.length; i++) {
    assert.equal(verifyMerkleProof(tree.getProof(i), tree.root, leaves[i]), true);
  }
  const fakeLeaf = keccak256(toUtf8Bytes("not-in-tree"));
  assert.equal(verifyMerkleProof(tree.getProof(0), tree.root, fakeLeaf), false);
});

test("Roster audit detects duplicate IDs, shared contacts, and fuzzy names locally", () => {
  const csv = [
    "Name,ID,Contact",
    "Amina Hassan,USR-101,+15550101",
    "Amna Hassan,USR-102,+15550102",
    "Carlos Rivera,USR-101,+15550103",
    "Lin Wei,USR-104,+15550101",
  ].join("\n");

  const audit = parseAndAuditRoster(csv, 1, 1);
  assert.equal(audit.totalCount, 4);
  assert.ok(audit.warnings.length >= 3);
  assert.ok(audit.recipients.every((r) => verifyMerkleProof(r.proof, audit.merkleRoot, r.leaf)));
});

test("Commercial 0.50% fee split and dust-free pro-rata sponsor refunds add up to 0 wei dust", () => {
  const split = computeCommercialFeeSplit(20_000_000n, 50n); // 20 USDT
  assert.equal(split.fee, 100_000n); // 0.10 USDT
  assert.equal(split.merchantNet, 19_900_000n); // 19.90 USDT
  assert.equal(split.fee + split.merchantNet, 20_000_000n);

  const refunds = computeProRataRefunds(1_833_333_333_333_333_333n, [
    { sponsor: "A", amount: 1_500_000_000_000_000_000n },
    { sponsor: "B", amount: 333_333_333_333_333_333n },
    { sponsor: "C", amount: 500_000_000_000_000_000n },
  ]);
  const sum = refunds.reduce((acc, r) => acc + r.refund, 0n);
  assert.equal(sum, 1_833_333_333_333_333_333n);
});

test("ML-DSA-65 backup export/import preserves exact key fingerprint", () => {
  const original = generateMLDSA65();
  const json = exportIdentityBackup(original);
  const restored = importIdentityBackup(json);
  assert.equal(restored.fingerprint, original.fingerprint);
  assert.equal(restored.publicKey.length, PQ_CONSTANTS.ML_DSA_65_PK_LEN);
});

test("Offline merchant bill tamper (lowering bill amount) is caught locally by ML-DSA-65", () => {
  const kp = generateMLDSA65();
  const common = {
    vaultAddress: "0x0000000000000000000000000000000000005161",
    voucherId: keccak256(toUtf8Bytes("VOUCHER_1")),
    merchant: "0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625",
    billId: keccak256(toUtf8Bytes("BILL_42")),
    nonce: 0n,
    deadline: 1999999999n,
  };
  const validDigest = computeRedeemDigest({ ...common, amount: 12_500_000n });
  const { signature } = signMLDSA65(validDigest, kp.secretKey);
  assert.equal(verifyMLDSA65Local(kp.publicKey, signature, validDigest), true);

  const tamperedDigest = computeRedeemDigest({ ...common, amount: 1_000_000n });
  assert.equal(verifyMLDSA65Local(kp.publicKey, signature, tamperedDigest), false);
});

test("SigilPass onchain SVG mirror and URL claim link parser work cleanly", () => {
  const svg = buildSigilPassSvg({
    tokenId: 7,
    tierLabel: "Citizen",
    mlDsaKeyHash: "0x" + "ab".repeat(32),
    address: "0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625",
    verifiedTxCount: 4,
  });
  assert.ok(svg.includes(">SigilPass<"));
  assert.ok(svg.includes("Soulbound No. 7<"));
  assert.ok(svg.includes("Verified transactions: 4<"));

  const parsed = parseClaimUrlParams("?tab=claim&campaign=3&code=XLAYERPQ");
  // New links keep the code behind the #, so it never reaches a server.
  assert.deepEqual(parseClaimUrlParams("?tab=claim", "#campaign=3&code=XLAYERPQ"), parsed);
  assert.equal(parsed.tab, "claim");
  assert.equal(parsed.campaign, "3");
  assert.equal(parsed.code, "XLAYERPQ");
});

// Same 64 cards and same hash as contracts/test/SigilPassCard.t.sol.
const CARDS_HASH = "0xb2a47a2221dd1c5be87823e618c4fee1d3f5bf7a095eff5f55e7c177b28b519b";

test("SigilPass preview matches the card the contract draws, character for character", () => {
  let rolling = "0x" + "00".repeat(32);
  for (let i = 0; i < 64; i++) {
    const mlDsaKeyHash = solidityPackedKeccak256(["string", "uint256"], ["SIGILPASS_CARD", i]);
    const svg = buildSigilPassSvg({
      tokenId: i * i + 1,
      tierLabel: ["Citizen", "Verified merchant", "Guardian"][i % 3],
      mlDsaKeyHash,
      address: "0x" + mlDsaKeyHash.slice(-40),
      verifiedTxCount: i * 37,
    });
    rolling = keccak256(concat([rolling, keccak256(toUtf8Bytes(svg))]));
  }
  assert.equal(rolling, CARDS_HASH);
});
