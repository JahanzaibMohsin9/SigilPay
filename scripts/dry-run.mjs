/**
 * Runs the whole product against X Layer Mainnet's real precompiles without sending a transaction.
 *
 *   npm run dry-run
 *
 * One `eth_call` deploys both contracts to made-up addresses and makes every kind of call with
 * real ML-DSA-65 and SLH-DSA signatures. X Layer forgets it all when the call ends.
 */
import { Interface, concat, getCreateAddress, parseEther, toBeHex } from "ethers";
import * as sigil from "./lib/sigil.mjs";

const { ZeroHash, id, generateMLDSA65, generateSLHDSA128s, signMLDSA65, signSLHDSA128s } = sigil;

const vaultAbi = new Interface(sigil.SIGIL_VAULT_ABI);
const sbtAbi = new Interface([...sigil.SIGIL_SBT_ABI, "function setVault(address vault)"]);
const harness = sigil.artifact("DryRun");
const harnessAbi = new Interface(harness.abi);

const lab = "0x5161000000000000000000000000000000005161";
const sbtAddress = getCreateAddress({ from: lab, nonce: 1 });
const vaultAddress = getCreateAddress({ from: lab, nonce: 2 });
const treasury = "0x000000000000000000000000000000000000fee5";
const shop = "0x00000000000000000000000000000000000054b0";
const browser = "0x000000000000000000000000000000000000b205";
const wallet = "0x0000000000000000000000000000000000003a11";

const user = generateMLDSA65();
const next = generateMLDSA65();
const passKey = generateMLDSA65();
const paper = generateSLHDSA128s();
const guardians = {
  ml: [generateMLDSA65(), generateMLDSA65(), generateMLDSA65()],
  slh: [generateSLHDSA128s(), generateSLHDSA128s(), generateSLHDSA128s()],
};

const each = parseEther("0.001");
const funding = each * 5n;
const now = Math.floor(Date.now() / 1000);
const later = now + 86400;
const voucherId = sigil.computeVoucherId(1, user.fingerprint);
const signedBy = (key, digest) => [key.publicKeyHex, signMLDSA65(digest, key.secretKey).signatureHex];

const steps = [];
const vaultCall = (label, name, args, extra = {}) =>
  steps.push({ label, to: vaultAddress, data: vaultAbi.encodeFunctionData(name, args), value: 0n, abi: vaultAbi, ...extra });
const sbtCall = (label, name, args, extra = {}) =>
  steps.push({ label, to: sbtAddress, data: sbtAbi.encodeFunctionData(name, args), value: 0n, abi: sbtAbi, ...extra });

sbtCall("Connect the pass contract to the vault", "setVault", [vaultAddress]);
vaultCall(
  "Create and fund a public campaign",
  "createCampaign",
  [
    sigil.campaignParams({
      title: "Dry run",
      voucherAmount: each,
      expiresAt: later,
      accessCode: "XLAYERPQ",
      guardians,
      merchants: [],
      open: false,
      funding,
    }),
  ],
  { value: funding }
);

const nullifier = sigil.computeOpenDropNullifier(1, 1, user.fingerprint);
const claimDigest = sigil.computeClaimDigest({
  vaultAddress,
  campaignId: 1,
  round: 1,
  nullifier,
  mlDsaKeyHash: user.fingerprint,
  owner: browser,
});
const [pk, sig] = signedBy(user, claimDigest);
const forged = `${sig.slice(0, 200)}${sig[200] === "0" ? "1" : "0"}${sig.slice(201)}`;
const claimWith = (signature) => [1, nullifier, [], "XLAYERPQ", browser, pk, signature];
vaultCall("Refuse a forged claim", "claimVoucher", claimWith(forged), { fails: "InvalidMLDSASignature" });
vaultCall("Claim a voucher and mint a SigilPass", "claimVoucher", claimWith(sig));
vaultCall("Refuse the same claim twice", "claimVoucher", claimWith(sig), { fails: "NullifierAlreadyUsed" });

const guardianDigest = (nonce, actionHash) => sigil.computeGuardianDigest({ vaultAddress, campaignId: 1, nonce, actionHash });
vaultCall("Approve a shop, 2 of 3 ML-DSA-65", "guardianSetMerchant", [
  1,
  shop,
  true,
  sigil.everydayPair(guardians.ml, guardianDigest(0, sigil.actions.setMerchant(shop, true))),
]);

const spend = each / 4n;
const bill = (label, nonce, amount = spend, key = user) => {
  const from = sigil.computeVoucherId(1, key.fingerprint);
  const b = { voucherId: from, merchant: shop, amount, billId: id(label), nonce, deadline: later };
  const [mlDsaPubKey, mlDsaSig] = signedBy(key, sigil.computeRedeemDigest({ vaultAddress, ...b }));
  return { ...b, mlDsaPubKey, mlDsaSig };
};
vaultCall("Pay a bill", "redeemVoucher", [bill("one", 0)]);
vaultCall("Settle two offline bills together", "batchRedeemVouchers", [[bill("two", 1), bill("three", 2)]]);

vaultCall(
  "Settle a good bill and skip one that can't be paid",
  "settleBills",
  [[bill("too much", sigil.ANY_ORDER, each), bill("any order", sigil.ANY_ORDER, each / 16n)]],
  { returns: ([paid]) => !paid[0] && paid[1] }
);
vaultCall("Refuse the same bill twice", "redeemVoucher", [bill("any order", sigil.ANY_ORDER, 1n)], { fails: "BillAlreadySettled" });

const passId = sigil.computePassId(voucherId, passKey.fingerprint);
const terms = { merchantLimit: shop, maxAmount: spend, maxUses: 2, expiresAt: later };
vaultCall("Grant a spending pass", "grantSpendingPass", [
  voucherId,
  passKey.fingerprint,
  ...Object.values(terms),
  ...signedBy(user, sigil.computeGrantPassDigest({ vaultAddress, voucherId, passKeyHash: passKey.fingerprint, ...terms, nonce: 3 })),
]);
const passSpend = (label, amount, uses) => {
  const b = { passId, merchant: shop, amount, billId: id(label), deadline: later };
  return [passId, shop, amount, b.billId, later, ...signedBy(passKey, sigil.computePassRedeemDigest({ vaultAddress, ...b, uses }))];
};
vaultCall("Spend with the pass", "redeemWithPass", passSpend("pass", spend / 2n, 0));
vaultCall("Refuse to overspend the pass", "redeemWithPass", passSpend("over", spend, 1), { fails: "PassLimitExceeded" });
vaultCall("Cancel the pass", "revokeSpendingPass", [
  voucherId,
  passId,
  ...signedBy(user, sigil.computeRevokePassDigest({ vaultAddress, voucherId, passId, nonce: 4 })),
]);

const freeze = (frozen, nonce) => [
  1,
  frozen,
  sigil.coldPair(guardians.slh.slice(1), guardianDigest(nonce, sigil.actions.setFrozen(frozen))),
];
vaultCall("Freeze, 2 of 3 SLH-DSA", "coldSetFrozen", freeze(true, 1));
vaultCall("Reopen, 2 of 3 SLH-DSA", "coldSetFrozen", freeze(false, 2));

const pass = { sbtAddress, tokenId: 1, mlDsaKeyHash: user.fingerprint };
sbtCall("Link a wallet", "linkWallet", [
  wallet,
  ...signedBy(user, sigil.computeLinkWalletDigest({ ...pass, newOwner: wallet, nonce: 0 })),
]);
sbtCall("Turn on a paper backup", "setRecoveryKey", [
  paper.fingerprint,
  ...signedBy(user, sigil.computeSetRecoveryDigest({ ...pass, recoveryHash: paper.fingerprint, nonce: 1 })),
]);
const rotate = sigil.computeRotateKeyDigest({ ...pass, newKeyHash: next.fingerprint, nextRecoveryHash: ZeroHash, nonce: 2 });
sbtCall("Recover with SLH-DSA", "rotateKeyWithSLHDSA", [
  1,
  ZeroHash,
  ...signedBy(next, rotate),
  paper.publicKeyHex,
  signSLHDSA128s(rotate, paper.secretKey).signatureHex,
]);
const mint = sigil.computeSbtMintDigest({ sbtAddress, recipient: browser, mlDsaKeyHash: user.fingerprint });
sbtCall("Refuse the retired key", "mintWithProof", [browser, ...signedBy(user, mint)], { fails: "KeyRetired" });
vaultCall("Move the old key's vouchers to the new key", "recoverVouchers", [user.fingerprint, [1]], {
  returns: ([moved]) => moved[0] === each / 16n,
});
vaultCall("Pay with the new key", "redeemVoucher", [bill("after recovery", sigil.ANY_ORDER, each / 16n, next)]);

// A private campaign where each person gets their own amount.
const list = (round) =>
  sigil.privateList({ campaignId: 2, round, secrets: [`first-${round}`, `second-${round}`], amounts: [each * 2n, each / 2n] });
const claimListed = (round, amount) => {
  const { nullifier: n, proof } = list(round);
  const digest = sigil.computeClaimDigest({
    vaultAddress, campaignId: 2, round, nullifier: n, mlDsaKeyHash: next.fingerprint, owner: browser,
  });
  return [2, n, proof, amount, browser, ...signedBy(next, digest)];
};
const privateParams = sigil.campaignParams({
  title: "Private dry run",
  voucherAmount: each,
  expiresAt: later,
  accessCode: "",
  guardians,
  merchants: [],
  open: true,
  funding,
  merkleRoot: list(1).root,
});
vaultCall("Refuse a campaign number that isn't next", "createCampaignAs", [7, privateParams], { value: funding, fails: "CampaignNumberTaken" });
vaultCall("Create a private campaign", "createCampaignAs", [2, privateParams], { value: funding });
vaultCall("Refuse more than the listed amount", "claimAmount", claimListed(1, each * 3n), { fails: "InvalidMerkleProof" });
vaultCall("Claim the listed amount", "claimAmount", claimListed(1, each * 2n));
const roundDigest = sigil.computeGuardianDigest({
  vaultAddress, campaignId: 2, nonce: 0, actionHash: sigil.actions.advanceRound(list(2).root),
});
vaultCall("Start a new round, 2 of 3 ML-DSA-65", "guardianAdvanceRound", [2, list(2).root, sigil.everydayPair(guardians.ml, roundDigest)]);
vaultCall("Refuse a code from the old round", "claimAmount", claimListed(1, each * 2n), { fails: "InvalidMerkleProof" });
vaultCall("Claim again in the new round", "claimAmount", claimListed(2, each * 2n));
vaultCall("The private campaign balances", "checkAccountingInvariant", [2], { returns: ([ok]) => ok });

sbtCall("Draw the card onchain", "tokenURI", [1]);
sbtCall("Read the new owner", "ownerOf", [1], { returns: ([owner]) => owner.toLowerCase() === wallet });
vaultCall("Books balance", "checkAccountingInvariant", [1], { returns: ([ok]) => ok });

const creations = [
  sigil.artifact("SigilPassSBT").bytecode.object,
  concat([
    sigil.artifact("SigilVault").bytecode.object,
    new Interface(["constructor(address,address,uint16)"]).encodeDeploy([sbtAddress, treasury, 50]),
  ]),
];
const data = harnessAbi.encodeFunctionData("run", [creations, steps.map((s) => [s.to, s.value, s.data])]);
const answer = await sigil.rpc("eth_call", [
  { to: lab, data, gas: toBeHex(45_000_000) },
  "latest",
  { [lab]: { code: harness.deployedBytecode.object, balance: toBeHex(parseEther("1")), nonce: "0x1" } },
]);
const [created, ok, gasUsed, results] = harnessAbi.decodeFunctionResult("run", answer);
if (created[0] !== sbtAddress || created[1] !== vaultAddress) throw new Error(`Contracts landed elsewhere: ${created}`);

let failed = 0;
steps.forEach((s, i) => {
  let note = "";
  let pass = ok[i];
  if (s.fails) {
    note = ok[i] ? "was accepted" : (s.abi.parseError(results[i])?.name ?? "unknown error");
    pass = note === s.fails;
  } else if (!ok[i]) {
    note = s.abi.parseError(results[i])?.name ?? results[i];
  } else if (s.returns) {
    const name = s.abi.getFunction(s.data.slice(0, 10));
    pass = s.returns(s.abi.decodeFunctionResult(name, results[i]));
  }
  if (!pass) failed++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${s.label.padEnd(50)} ${String(gasUsed[i]).padStart(9)} gas  ${note}`);
});
console.log(`\n${steps.length - failed} of ${steps.length} passed on X Layer Mainnet's precompiles. Nothing was sent.`);
process.exitCode = failed ? 1 : 0;
