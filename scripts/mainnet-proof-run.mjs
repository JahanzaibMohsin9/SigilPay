/**
 * Sends one real transaction for every feature and records it in deployment.mainnet.json.
 *
 *   npm run proof:mainnet
 *
 * Progress and every key it makes are kept in .proof/ (never committed), so it can be stopped
 * and started again without paying twice. The public campaign it creates stays open afterwards.
 */
import fs from "node:fs";
import path from "node:path";
import { Contract, Interface, JsonRpcProvider, Wallet, formatEther, getBytes, hexlify, parseEther, randomBytes } from "ethers";
import * as sigil from "./lib/sigil.mjs";
import { confirm, needKey } from "./lib/ask.mjs";
import { writeGasTable } from "./lib/gas-table.mjs";

const { ZeroHash, id, signMLDSA65, signSLHDSA128s } = sigil;
const manifest = sigil.readManifest();
const { vaultAddress, sbtAddress } = manifest;
if (!vaultAddress || !sbtAddress) {
  console.error("Deploy the contracts first: npm run deploy:mainnet");
  process.exit(1);
}

const provider = new JsonRpcProvider(sigil.RPC_URL, sigil.CHAIN_ID, { staticNetwork: true, pollingInterval: 1000 });
const deployer = new Wallet(needKey("DEPLOYER_PRIVATE_KEY"), provider);
const vaultAbi = new Interface(sigil.SIGIL_VAULT_ABI);
const vault = new Contract(vaultAddress, sigil.SIGIL_VAULT_ABI, provider);
const sbt = new Contract(sbtAddress, sigil.SIGIL_SBT_ABI, provider);
if ((await sigil.versionOf(vaultAddress)) < sigil.VAULT_VERSION) {
  console.error("deployment.mainnet.json still points at the older contracts. Run: npm run release");
  process.exit(1);
}

// ---- Saved progress ----

const stateDir = path.join(sigil.ROOT, process.env.PROOF_STATE || ".proof");
const stateFile = path.join(stateDir, `${vaultAddress.toLowerCase()}.json`);
fs.mkdirSync(stateDir, { recursive: true });
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { seeds: {}, notes: {}, steps: {} };
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));

/** A value decided once and then kept, even across runs. */
function keep(group, name, make) {
  if (!(name in state[group])) {
    state[group][name] = make();
    save();
  }
  return state[group][name];
}
const seed = (name, bytes) => getBytes(keep("seeds", name, () => hexlify(randomBytes(bytes))));
const everyday = (name) => sigil.generateMLDSA65(seed(name, 32));
const cold = (name) => sigil.generateSLHDSA128s(seed(name, 48));
const helper = (name) => new Wallet(hexlify(seed(name, 32)), provider);
const now = () => Math.floor(Date.now() / 1000);

/** Sends one transaction, or picks up the one already sent for this step. */
async function step(name, label, build, from = deployer) {
  let entry = state.steps[name];
  if (!entry) {
    const tx = await build();
    const sent = await from.sendTransaction(tx);
    entry = state.steps[name] = { hash: sent.hash };
    save();
  }
  if (!entry.gasUsed) {
    const receipt = await provider.waitForTransaction(entry.hash, 1, 180_000);
    if (receipt.status !== 1) {
      delete state.steps[name];
      save();
      throw new Error(`${label} failed onchain: ${sigil.EXPLORER}/tx/${entry.hash}`);
    }
    entry.gasUsed = String(receipt.gasUsed);
    entry.block = receipt.blockNumber;
    entry.label = label;
    save();
  }
  console.log(`${label.padEnd(46)} ${entry.gasUsed.padStart(9)} gas  ${sigil.EXPLORER}/tx/${entry.hash}`);
  return entry;
}
const vaultTx = (fn, args, value = 0n) => ({ to: vaultAddress, data: vaultAbi.encodeFunctionData(fn, args), value });
const sbtTx = (fn, args) => ({ to: sbtAddress, data: sbt.interface.encodeFunctionData(fn, args) });
const check = (ok, what) => {
  if (!ok) throw new Error(`Check failed: ${what}`);
  console.log(`  ok: ${what}`);
};

async function createdCampaign(entry) {
  const receipt = await provider.getTransactionReceipt(entry.hash);
  for (const log of receipt.logs) {
    const parsed = vaultAbi.parseLog(log);
    if (parsed?.name === "CampaignCreated") return parsed.args.campaignId;
  }
  throw new Error("No CampaignCreated event in that transaction.");
}

const signedBy = (key, digest) => [key.publicKeyHex, signMLDSA65(digest, key.secretKey).signatureHex];

function claimArgs(campaignId, key, owner, accessCode) {
  const nullifier = sigil.computeOpenDropNullifier(campaignId, 1, key.fingerprint);
  const digest = sigil.computeClaimDigest({
    vaultAddress,
    campaignId,
    round: 1,
    nullifier,
    mlDsaKeyHash: key.fingerprint,
    owner,
  });
  return [campaignId, nullifier, [], accessCode, owner, ...signedBy(key, digest)];
}

// ---- The plan and what it costs ----

const each = parseEther(process.env.PROOF_VOUCHER_OKB || "0.0005");
const vouchers = BigInt(process.env.PROOF_VOUCHERS || 40);
const pool = each * vouchers;
const relayerKey = process.env.RELAYER_PRIVATE_KEY ? new Wallet(needKey("RELAYER_PRIVATE_KEY")) : null;
const relayerTarget = parseEther(process.env.RELAYER_FUND_OKB || "0.01");
// A relayer that still has most of its gas money doesn't get more.
const relayerShort = relayerKey && (await provider.getBalance(relayerKey.address)) < relayerTarget / 2n;
const relayerFund = relayerShort || state.steps.fundRelayer ? relayerTarget : 0n;
// Odd amounts on purpose, so the refund has a remainder to deal with.
const stakes = [300_000_000_000_007n, 200_000_000_000_011n, 100_000_000_000_013n];
const smallVoucher = 50_000_000_000_003n;
const helperGas = parseEther("0.0002");
const privateAmounts = [each / 5n, each / 10n];
const privatePool = privateAmounts[0] + privateAmounts[1];

const balance = await provider.getBalance(deployer.address);
const need = pool + privatePool + relayerFund + stakes.reduce((a, b) => a + b, 0n) + helperGas * 2n + parseEther("0.002");
console.log(`Deployer ${deployer.address} holds ${formatEther(balance)} OKB.`);
console.log(`Public campaign: ${vouchers} vouchers of ${formatEther(each)} OKB, ${formatEther(pool)} OKB in all.`);
if (!relayerKey) console.log("No RELAYER_PRIVATE_KEY in .env, so the relayer isn't funded.");
else if (relayerFund) console.log(`Relayer ${relayerKey.address} gets ${formatEther(relayerFund)} OKB for gas.`);
else console.log(`Relayer ${relayerKey.address} already has enough OKB for gas.`);
if (Object.keys(state.steps).length === 0) {
  if (balance < need) {
    console.error(`This needs about ${formatEther(need)} OKB. Top up, or lower PROOF_VOUCHERS in .env.`);
    process.exit(1);
  }
  await confirm(`Spend up to ${formatEther(need)} OKB on X Layer Mainnet?`);
}
console.log("");

// ---- Public campaign ----

const accessCode = "XLAYERPQ";
const guardians = {
  ml: ["ml-1", "ml-2", "ml-3"].map(everyday),
  slh: ["slh-1", "slh-2", "slh-3"].map(cold),
};
fs.writeFileSync(
  path.join(stateDir, "public-campaign-guardian-keys.json"),
  JSON.stringify(
    {
      protocol: "SigilPay",
      kind: "guardian-keys",
      version: 1,
      everyday: guardians.ml.map((g) => ({ publicKey: g.publicKeyHex, secretKey: g.secretKeyHex })),
      cold: guardians.slh.map((g) => ({ publicKey: g.publicKeyHex, secretKey: g.secretKeyHex })),
    },
    null,
    2
  )
);

const created = await step("createCampaign", "Create and fund the public campaign", () =>
  vaultTx(
    "createCampaign",
    [
      sigil.campaignParams({
        title: "X Layer community drop",
        voucherAmount: each,
        expiresAt: now() + 45 * 86400,
        accessCode,
        guardians,
        merchants: [deployer.address],
        open: true,
        funding: pool,
      }),
    ],
    pool
  )
);
const campaignId = await createdCampaign(created);

if (relayerFund) {
  await step("fundRelayer", "Fund the relayer", () => ({ to: relayerKey.address, value: relayerFund }));
}

const user = everyday("user");
const shop = helper("shop");
const browserOwner = helper("browser-owner").address;
await step("claimAndMint", "Claim with ML-DSA-65 and mint a SigilPass", () =>
  vaultTx("claimVoucher", claimArgs(campaignId, user, browserOwner, accessCode))
);
const voucherId = sigil.computeVoucherId(campaignId, user.fingerprint);
// Saved, because after the recovery below this key no longer points at a pass.
if (!state.notes.tokenId) {
  state.notes.tokenId = String(await sbt.tokenOfKeyHash(user.fingerprint));
  save();
}
check(Number(state.notes.tokenId) > 0, `SigilPass No. ${state.notes.tokenId} belongs to the claiming key`);

const deadline = keep("notes", "deadline", () => now() + 7 * 86400);
const bill = (label, amount, nonce) => {
  const b = { voucherId, merchant: shop.address, amount, billId: id(`${vaultAddress}:${label}`), nonce, deadline };
  const [mlDsaPubKey, mlDsaSig] = signedBy(user, sigil.computeRedeemDigest({ vaultAddress, ...b }));
  return { ...b, mlDsaPubKey, mlDsaSig };
};
const spend = (each * 4n) / 10n;
const paid = await step("redeem", "Pay a shop, 99.50% net and 0.50% fee", () => vaultTx("redeemVoucher", [bill("one", spend, 0)]));
const shopGot = (await provider.getBalance(shop.address, paid.block)) - (await provider.getBalance(shop.address, paid.block - 1));
check(shopGot === spend - (spend * 50n) / 10000n, `the shop received ${formatEther(shopGot)} of ${formatEther(spend)} OKB`);

await step("batchRedeem", "Settle two offline bills together", () =>
  vaultTx("batchRedeemVouchers", [[bill("two", each / 10n, 1), bill("three", each / 10n, 2)]])
);

const settled = await step("settleBills", "Settle a good bill and skip one that can't be paid", () =>
  vaultTx("settleBills", [[bill("too much", each, sigil.ANY_ORDER), bill("any order", each / 20n, sigil.ANY_ORDER)]])
);
const settledLogs = (await provider.getTransactionReceipt(settled.hash)).logs.map((log) => vaultAbi.parseLog(log)?.name);
check(settledLogs.includes("BillSkipped") && settledLogs.includes("VoucherRedeemed"), "the good bill was paid and the other was skipped");

// ---- Spending pass ----

const passKey = everyday("pass");
const passId = sigil.computePassId(voucherId, passKey.fingerprint);
const terms = { merchantLimit: shop.address, maxAmount: each / 5n, maxUses: 2, expiresAt: deadline };
await step("grantPass", "Grant a limited spending pass", () =>
  vaultTx("grantSpendingPass", [
    voucherId,
    passKey.fingerprint,
    ...Object.values(terms),
    ...signedBy(user, sigil.computeGrantPassDigest({ vaultAddress, voucherId, passKeyHash: passKey.fingerprint, ...terms, nonce: 3 })),
  ])
);
await step("passSpend", "Spend with the pass", () => {
  const b = { passId, merchant: shop.address, amount: each / 10n, billId: id(`${vaultAddress}:pass`), deadline };
  return vaultTx("redeemWithPass", [
    passId,
    b.merchant,
    b.amount,
    b.billId,
    deadline,
    ...signedBy(passKey, sigil.computePassRedeemDigest({ vaultAddress, ...b, uses: 0 })),
  ]);
});
await step("revokePass", "Cancel the pass", () =>
  vaultTx("revokeSpendingPass", [
    voucherId,
    passId,
    ...signedBy(user, sigil.computeRevokePassDigest({ vaultAddress, voucherId, passId, nonce: 4 })),
  ])
);

// ---- Guardians ----

const guardianDigest = (nonce, actionHash) => sigil.computeGuardianDigest({ vaultAddress, campaignId, nonce, actionHash });
await step("guardianAction", "Approve a shop, 2 of 3 ML-DSA-65", () =>
  vaultTx("guardianSetMerchant", [
    campaignId,
    shop.address,
    true,
    sigil.everydayPair(guardians.ml, guardianDigest(0, sigil.actions.setMerchant(shop.address, true))),
  ])
);
const setFrozen = (frozen, nonce, keys) =>
  vaultTx("coldSetFrozen", [campaignId, frozen, sigil.coldPair(keys, guardianDigest(nonce, sigil.actions.setFrozen(frozen)))]);
await step("coldFreeze", "Freeze, 2 of 3 SLH-DSA", () => setFrozen(true, 1, guardians.slh.slice(0, 2)));
await step("coldUnfreeze", "Reopen, 2 of 3 SLH-DSA", () => setFrozen(false, 2, guardians.slh.slice(1)));
check(!(await vault.getCampaign(campaignId)).frozen, "the public campaign is open again");

// ---- Wallet linking and recovery ----

const linkedWallet = helper("linked-wallet").address;
const paper = cold("paper");
const newKey = everyday("user-new");
const pass = { sbtAddress, tokenId: state.notes.tokenId, mlDsaKeyHash: user.fingerprint };
await step("linkWallet", "Move the SigilPass to a wallet", () =>
  sbtTx("linkWallet", [
    linkedWallet,
    ...signedBy(user, sigil.computeLinkWalletDigest({ ...pass, newOwner: linkedWallet, nonce: 0 })),
  ])
);
await step("setRecoveryKey", "Turn on a paper backup", () =>
  sbtTx("setRecoveryKey", [
    paper.fingerprint,
    ...signedBy(user, sigil.computeSetRecoveryDigest({ ...pass, recoveryHash: paper.fingerprint, nonce: 1 })),
  ])
);
await step("recoverKey", "Recover the pass with SLH-DSA", () => {
  const digest = sigil.computeRotateKeyDigest({ ...pass, newKeyHash: newKey.fingerprint, nextRecoveryHash: ZeroHash, nonce: 2 });
  return sbtTx("rotateKeyWithSLHDSA", [
    pass.tokenId,
    ZeroHash,
    ...signedBy(newKey, digest),
    paper.publicKeyHex,
    signSLHDSA128s(digest, paper.secretKey).signatureHex,
  ]);
});
check((await sbt.ownerOf(pass.tokenId)) === linkedWallet, "the linked wallet holds the pass");
check((await sbt.tokenOfKeyHash(newKey.fingerprint)) === BigInt(pass.tokenId), "the new key controls the pass");
check(await sbt.retiredKey(user.fingerprint), "the old key is retired");

const moved = await step("recoverVouchers", "Move the old key's vouchers to the new key", () =>
  vaultTx("recoverVouchers", [user.fingerprint, [campaignId]])
);
const newVoucher = await vault.vouchers(sigil.computeVoucherId(campaignId, newKey.fingerprint), { blockTag: moved.block });
check(newVoucher.balance > 0n, `the new key holds the ${formatEther(newVoucher.balance)} OKB that was left`);

// ---- A private list with an amount for each person ----

const list = (id) => sigil.privateList({ campaignId: id, round: 1, secrets: [hexlify(seed("code-1", 16)), hexlify(seed("code-2", 16))], amounts: privateAmounts });
const privateCreated = await step("createPrivateCampaign", "Create a private campaign with set amounts", async () => {
  const expected = await vault.nextCampaignId();
  return vaultTx(
    "createCampaignAs",
    [
      expected,
      sigil.campaignParams({
        title: "Private list proof",
        voucherAmount: privateAmounts[0],
        expiresAt: now() + 7 * 86400,
        accessCode: "",
        guardians,
        merchants: [],
        open: true,
        funding: privatePool,
        merkleRoot: list(expected).root,
      }),
    ],
    privatePool
  );
});
const privateId = await createdCampaign(privateCreated);
await step("claimAmount", "Claim the amount on the list", () => {
  const { nullifier, proof, amount } = list(privateId);
  const digest = sigil.computeClaimDigest({
    vaultAddress,
    campaignId: privateId,
    round: 1,
    nullifier,
    mlDsaKeyHash: newKey.fingerprint,
    owner: linkedWallet,
  });
  return vaultTx("claimAmount", [privateId, nullifier, proof, amount, linkedWallet, ...signedBy(newKey, digest)]);
});

// ---- Three sponsors and an exact refund ----

const sponsors = [deployer, helper("sponsor-2"), helper("sponsor-3")];
for (const i of [1, 2]) {
  await step(`fundSponsor${i + 1}`, `Give sponsor ${i + 1} some OKB`, () => ({
    to: sponsors[i].address,
    value: stakes[i] + helperGas,
  }));
}
const wait = Number(process.env.PROOF_REFUND_SECONDS || 120);
const short = await step("createRefundCampaign", `Create a campaign that ends in ${wait} seconds`, async () => {
  state.notes.refundAt = (await provider.getBlock("latest")).timestamp + wait;
  save();
  return vaultTx(
    "createCampaign",
    [
      sigil.campaignParams({
        title: "Refund proof",
        voucherAmount: smallVoucher,
        expiresAt: state.notes.refundAt,
        accessCode: "",
        guardians,
        merchants: [],
        open: true,
        funding: stakes[0],
      }),
    ],
    stakes[0]
  );
});
const refundId = await createdCampaign(short);
for (const i of [1, 2]) {
  await step(`sponsor${i + 1}`, `Sponsor ${i + 1} adds to the pool`, () => vaultTx("fundCampaign", [refundId, stakes[i]], stakes[i]), sponsors[i]);
}
await step("refundCampaignClaim", "One voucher is claimed before it ends", () =>
  vaultTx("claimVoucher", claimArgs(refundId, everyday("refund-user"), browserOwner, ""))
);
while ((await provider.getBlock("latest")).timestamp <= state.notes.refundAt) {
  process.stdout.write(`\rWaiting for the campaign to end, ${Math.max(0, state.notes.refundAt - now())} s   `);
  await new Promise((resolve) => setTimeout(resolve, 3000));
}
process.stdout.write("\r");
const refund = await step("refund", "Return unclaimed money to three sponsors", () => vaultTx("refundExpired", [refundId]));
const receipt = await provider.getTransactionReceipt(refund.hash);
let returned = 0n;
for (const [i, sponsor] of sponsors.entries()) {
  const [before, after] = await Promise.all([
    provider.getBalance(sponsor.address, refund.block - 1),
    provider.getBalance(sponsor.address, refund.block),
  ]);
  // The deployer also paid for this transaction, so its gas is added back.
  returned += after - before + (i === 0 ? receipt.fee : 0n);
}
const unclaimed = stakes.reduce((a, b) => a + b, 0n) - smallVoucher;
const after = await vault.getCampaign(refundId);
check(after.totalRefunded === unclaimed && after.unclaimedBalance === 0n, `${unclaimed} wei refunded and 0 wei left behind`);
check(returned === unclaimed, "the three sponsors received exactly that amount");
for (const c of [campaignId, privateId, refundId]) {
  const [ok, lhs] = await vault.checkAccountingInvariant(c);
  check(ok, `campaign ${c} balances at ${lhs} wei`);
}

// ---- Records ----

const internal = new Set(["fundSponsor2", "fundSponsor3", "fundRelayer"]);
const shown = Object.entries(state.steps).filter(([name]) => !internal.has(name));
sigil.writeManifest({
  ...manifest,
  demoCampaignId: Number(campaignId),
  demoAccessCode: accessCode,
  refundCampaignId: Number(refundId),
  proofTransactions: Object.fromEntries(shown.map(([name, s]) => [name, s.hash])),
  gasUsed: Object.fromEntries(shown.map(([name, s]) => [name, Number(s.gasUsed)])),
});
writeGasTable(shown.map(([, s]) => s), sigil.readManifest());
console.log(`\nDone. ${shown.length} proofs saved in ${path.basename(sigil.manifestPath)}. Next: npm run judge`);
