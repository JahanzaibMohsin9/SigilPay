import test from "node:test";
import assert from "node:assert/strict";
import { ZeroAddress, ZeroHash, keccak256, toUtf8Bytes } from "ethers";
import { generateMLDSA65, generateSLHDSA128s, signMLDSA65, signSLHDSA128s } from "../src/lib/pq.js";
import { ANY_ORDER, computeRedeemDigest, computeVoucherId } from "../src/lib/contracts.js";
import { frameCollector, payLink, paymentFor, readPayLink, toFrames } from "../src/lib/checkout.js";
import { buildMerkleTree, computeAmountLeaf, computeLeaf, parseAndAuditRoster, verifyMerkleProof } from "../src/lib/merkle.js";
import { DEPLOYED } from "../src/lib/xlayer.js";
import { guardianCode, importGuardianKeys, exportGuardianKeys, readGuardianCode } from "../src/lib/guardianKeys.js";
import { approvalText, askDigest, askLink, guardianAction, readApproval, readAsk } from "../src/lib/guardianActions.js";

const vault = "0x00000000000000000000000000000000000051A1";
const shop = "0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625";
const bill = {
  campaignId: "7",
  merchantAddr: shop,
  amount: "1500000000000000",
  billId: keccak256(toUtf8Bytes("bill")),
  deadline: 2_000_000_000,
  merchantName: "Café & Co #1",
};

test("A payment link carries the whole bill", () => {
  assert.deepEqual(readPayLink(payLink("https://x.test", bill, vault), vault), { ...bill, wrongVault: false });
  assert.equal(readPayLink(payLink("https://x.test", bill, vault), shop).wrongVault, true);
});

test("A damaged payment link is refused", () => {
  const link = payLink("https://x.test", bill, vault);
  const made = (change) => readPayLink(payLink("https://x.test", { ...bill, ...change }, vault), vault);
  assert.ok(link.length < 190, "short enough for a coarse QR code");
  assert.equal(made({ amount: "0" }), null);
  assert.equal(made({ merchantAddr: ZeroAddress }), null);
  assert.equal(readPayLink(link.replace("#pay=", "#pay=A"), vault), null);
  assert.equal(readPayLink(link.replace(/pay=.{9}/, "pay="), vault), null);
  for (const text of ["", "hello", "https://x.test/?tab=claim#campaign=1&code=A", null, undefined]) assert.equal(readPayLink(text, vault), null);
});

test("A signed bill survives the moving QR code in any order, with repeats and strangers mixed in", () => {
  const key = generateMLDSA65();
  for (const nonce of [ANY_ORDER, 4]) {
    const voucherId = computeVoucherId(7, key.fingerprint);
    const digest = computeRedeemDigest({ vaultAddress: vault, voucherId, merchant: shop, amount: bill.amount, billId: bill.billId, nonce, deadline: bill.deadline });
    const signed = { billId: bill.billId, nonce, publicKeyHex: key.publicKeyHex, signatureHex: signMLDSA65(digest, key.secretKey).signatureHex };
    const frames = toFrames(signed);
    assert.ok(frames.length > 5 && frames.every((f) => f.length < 340));
    const collect = frameCollector();
    const order = [...frames.slice(3), frames[5], "https://example.com", ...frames.slice(0, 2)];
    for (const f of order) assert.equal(collect(f).signed, null);
    assert.deepEqual(collect(frames[2]).signed, signed);
  }
});

test("Each person's own amount is part of the private list", () => {
  const list = parseAndAuditRoster("Ann,1,@a,2.5\nBob,2,@b,1", 9, 2, "0xabcd", 2, 6);
  assert.equal(list.totalAmount, 3_500_000n);
  assert.equal(list.amountsOk, true);
  const [ann] = list.recipients;
  assert.equal(ann.leaf, computeAmountLeaf(9, 2, ann.nullifier, 2_500_000n));
  assert.equal(verifyMerkleProof(ann.proof, list.merkleRoot, ann.leaf), true);
  assert.equal(verifyMerkleProof(ann.proof, list.merkleRoot, computeAmountLeaf(9, 2, ann.nullifier, 2_500_001n)), false);
  assert.notEqual(ann.leaf, computeLeaf(9, 2, ann.nullifier));
  for (const bad of ["", "0", "-1", "lots", "1.1234567"]) {
    assert.equal(parseAndAuditRoster(`Ann,1,@a,${bad}`, 9, 2, "0xabcd", 2, 6).amountsOk, false, bad);
  }
  assert.equal(buildMerkleTree([ann.leaf]).root, ann.leaf);
});

const people = Array.from({ length: 3 }, () => ({ ml: [generateMLDSA65()], slh: [generateSLHDSA128s()] }));

test("A guardian code names both keys and catches typos", () => {
  const code = guardianCode(people[0]);
  assert.deepEqual(readGuardianCode(` ${code} `), { ml: people[0].ml[0].fingerprint, slh: people[0].slh[0].fingerprint });
  const wrong = code[10] === "a" ? "b" : "a";
  assert.equal(readGuardianCode(code.slice(0, 10) + wrong + code.slice(11)), null);
  assert.equal(readGuardianCode("SIGIL-123"), null);
  const file = importGuardianKeys(exportGuardianKeys(people[0]));
  assert.equal(file.ml.length, 1);
  assert.equal(guardianCode(file), code);
  const two = { ml: [people[0].ml[0], people[1].ml[0]], slh: [people[0].slh[0], people[1].slh[0]] };
  assert.throws(() => importGuardianKeys(exportGuardianKeys(two)));
});

test("Guardians on two devices approve exactly one action", () => {
  DEPLOYED.vaultAddress = vault;
  try {
    const targets = { approve: shop, remove: shop, cancel: bill.billId, round: ZeroHash, freeze: "", reopen: "" };
    targets.replace = people.map((p) => p.ml[0].fingerprint).join(",");
    for (const [job, target] of Object.entries(targets)) {
      const ask = readAsk(askLink("https://x.test", { campaignId: "3", nonce: "8", ...guardianAction(job, target) }));
      assert.equal(ask?.job, job);
      const key = people[1][ask.tier][0];
      const sign = ask.tier === "ml" ? signMLDSA65 : signSLHDSA128s;
      const text = approvalText(ask, key, sign(askDigest(ask), key.secretKey).signatureHex);
      const allowed = people.map((p) => p[ask.tier][0].fingerprint);
      assert.equal(readApproval(`  ${text}\n`, ask, allowed).fingerprint, key.fingerprint);
      assert.throws(() => readApproval(text, { ...ask, nonce: "9" }, allowed), /out of date/);
      assert.throws(() => readApproval(text, { ...ask, campaignId: "4" }, allowed), /something else/);
      assert.throws(() => readApproval(text, ask, allowed.slice(0, 1)), /aren't guardians/);
      const forged = approvalText(ask, key, sign(askDigest({ ...ask, nonce: "9" }), key.secretKey).signatureHex);
      assert.throws(() => readApproval(forged, ask, allowed), /signature/);
    }
    assert.equal(guardianAction("approve", ZeroAddress), null);
    assert.equal(guardianAction("toString", shop), null);
    assert.equal(guardianAction("replace", Array(3).fill(ZeroHash.replace(/0$/, "1")).join(",")), null);
    assert.equal(readAsk("https://x.test/#ask=zzz"), null);
  } finally {
    DEPLOYED.vaultAddress = "";
  }
});

test("Only the right campaign, shop and amount count as a bill being paid", () => {
  const good = { billId: bill.billId, campaignId: "7", merchant: shop, gross: BigInt(bill.amount) };
  assert.equal(paymentFor(bill, good), "paid");
  assert.equal(paymentFor(bill, { ...good, gross: good.gross - 1n }), "short");
  assert.equal(paymentFor(bill, { ...good, campaignId: "8" }), "", "a campaign with a made-up token");
  assert.equal(paymentFor(bill, { ...good, merchant: vault }), "");
  assert.equal(paymentFor(bill, { ...good, billId: ZeroHash }), "");
});
