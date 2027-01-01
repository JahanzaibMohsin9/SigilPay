/**
 * Runs what a new visitor does on the live site, in one read-only call to the deployed contracts:
 * claim a voucher, pay the demo shop, then link a wallet. Uses a fresh key and the app's own code.
 *
 *   npm run simulate
 *
 * X Layer works through every step with real signatures and then forgets it. Nothing is sent.
 */
import { Interface, Wallet, ZeroAddress, hexlify, randomBytes } from "ethers";
import * as sigil from "./lib/sigil.mjs";
import { DEPLOYED } from "../web/src/lib/xlayer.js";
import { SIGIL_SBT_ABI, SIGIL_VAULT_ABI } from "../web/src/lib/contracts.js";

const { vaultAddress, sbtAddress, demoCampaignId: campaignId, demoAccessCode } = sigil.readManifest();
if (!vaultAddress || !sbtAddress) {
  console.error("deployment.mainnet.json has no contract addresses.");
  process.exit(1);
}
const vault = new Interface(SIGIL_VAULT_ABI);
const sbt = new Interface(SIGIL_SBT_ABI);
const multicall = new Interface([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[])",
]);
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const ask = async (to, iface, fn, args) =>
  iface.decodeFunctionResult(fn, await sigil.rpc("eth_call", [{ to, data: iface.encodeFunctionData(fn, args) }, "latest"]));

const [campaign] = await ask(vaultAddress, vault, "getCampaign", [campaignId]);
const [supply] = await ask(sbtAddress, sbt, "totalSupply", []);
const key = sigil.generateMLDSA65(randomBytes(32));
const owner = Wallet.createRandom().address;
const newWallet = Wallet.createRandom().address;
const sign = (digest) => sigil.signMLDSA65(digest, key.secretKey).signatureHex;
const tokenId = supply + 1n;

const nullifier = sigil.computeOpenDropNullifier(campaignId, campaign.round, key.fingerprint);
const claim = sigil.computeClaimDigest({
  vaultAddress, campaignId, round: campaign.round, nullifier, mlDsaKeyHash: key.fingerprint, owner,
});
const bill = {
  voucherId: sigil.computeVoucherId(campaignId, key.fingerprint),
  merchant: DEPLOYED.demoShop,
  amount: campaign.voucherAmount / 5n,
  billId: hexlify(randomBytes(32)),
  nonce: (await sigil.versionOf(vaultAddress)) >= 2 ? sigil.ANY_ORDER : 0n,
  deadline: Math.floor(Date.now() / 1000) + 3600,
};
const link = sigil.computeLinkWalletDigest({
  sbtAddress, tokenId, mlDsaKeyHash: key.fingerprint, newOwner: newWallet, nonce: 0,
});

const steps = [
  ["Claim a voucher and mint a SigilPass", vaultAddress, vault, "claimVoucher",
    [campaignId, nullifier, [], demoAccessCode, owner, key.publicKeyHex, sign(claim)]],
  ["Count after claiming", sbtAddress, sbt, "passData", [tokenId], (r) => r.verifiedTxCount === 1n],
  ["Pay the demo shop", vaultAddress, vault, "redeemVoucher",
    [{ ...bill, mlDsaPubKey: key.publicKeyHex, mlDsaSig: sign(sigil.computeRedeemDigest({ vaultAddress, ...bill })) }]],
  ["Count after paying", sbtAddress, sbt, "passData", [tokenId], (r) => r.verifiedTxCount === 2n],
  ["Link the pass to a wallet", sbtAddress, sbt, "linkWallet", [newWallet, key.publicKeyHex, sign(link)]],
  ["The wallet holds the pass", sbtAddress, sbt, "ownerOf", [tokenId], (r) => r[0] === newWallet],
  ["Books balance", vaultAddress, vault, "checkAccountingInvariant", [campaignId], (r) => r[0]],
];
const data = multicall.encodeFunctionData("aggregate3", [
  steps.map(([, target, iface, fn, args]) => ({ target, allowFailure: true, callData: iface.encodeFunctionData(fn, args) })),
]);
const result = await sigil.rpc("eth_call", [{ from: ZeroAddress, to: MULTICALL, data, gas: "0x2faf080" }, "latest"]);
const [answers] = multicall.decodeFunctionResult("aggregate3", result);

let failed = 0;
steps.forEach(([label, , iface, fn, , check], i) => {
  const { success, returnData } = answers[i];
  const ok = success && (!check || check(iface.decodeFunctionResult(fn, returnData)));
  if (!ok) failed++;
  const why = success ? "" : iface.parseError(returnData)?.name || returnData.slice(0, 74);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${why ? `  ${why}` : ""}`);
});
console.log(`\n${steps.length - failed} of ${steps.length} passed against the live contracts. Nothing was sent.`);
process.exit(failed ? 1 : 0);
