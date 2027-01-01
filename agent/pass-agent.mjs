/**
 * Spends from a SigilPay spending pass without a wallet or any gas. The pass is a key with a limit
 * the contract enforces, so whoever runs this can never spend more than its owner allowed.
 */
import { Contract, Interface, JsonRpcProvider, ZeroAddress, ZeroHash, formatUnits, getBytes, hexlify, parseUnits, randomBytes } from "ethers";
import { readIdentityBackup, signMLDSA65 } from "../web/src/lib/pq.js";
import { SIGIL_VAULT_ABI, computePassRedeemDigest } from "../web/src/lib/contracts.js";
import { readAddress } from "../web/src/lib/xlayer.js";
import { readPayLink } from "../web/src/lib/checkout.js";

const CHAIN_ID = 196;
const TEN_MINUTES = 600;
const EXPLORER = "https://www.oklink.com/x-layer/tx";
const vaultAbi = new Interface(SIGIL_VAULT_ABI);
const TOKEN_ABI = ["function symbol() view returns (string)", "function decimals() view returns (uint8)"];

const WHY = {
  BillAlreadySettled: "This bill has already been paid.",
  RATE_LIMITED: "The relayer has had too many requests. Try again later.",
  DISABLED: "The relayer isn't running right now.",
  OUT_OF_FUNDS: "The relayer is out of gas money. Try again later.",
  CampaignFrozen: "The campaign's guardians have frozen it.",
  CampaignExpired: "The campaign has ended.",
  MerchantNotApproved: "The campaign hasn't approved that shop.",
};

/** The relayer signs nothing it isn't given, but the payment should still travel encrypted. */
function checkRelay(url) {
  const { protocol, hostname, href } = new URL(url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  if (protocol !== "https:" && !(protocol === "http:" && local)) throw new Error("The relayer's address has to start with https.");
  return href;
}

export class PassAgent {
  #secretKey;
  #queue = Promise.resolve();

  /** `json` is the text of a pass file saved from the app. */
  constructor(json, { rpcUrl = "https://rpc.xlayer.tech", relay } = {}) {
    const file = JSON.parse(json);
    if (file.kind !== "spending-pass" || !readAddress(file.vault)) throw new Error("That isn't a SigilPay spending pass file.");
    const key = readIdentityBackup(json);
    this.#secretKey = getBytes(key.secretKeyHex);
    this.publicKeyHex = key.publicKeyHex;
    this.passId = file.passId;
    this.vaultAddress = readAddress(file.vault);
    this.relay = checkRelay(relay || file.relay);
    this.provider = new JsonRpcProvider(rpcUrl, CHAIN_ID, { staticNetwork: true, batchMaxCount: 10 });
    this.vault = new Contract(this.vaultAddress, SIGIL_VAULT_ABI, this.provider);
  }

  async #load() {
    const pass = await this.vault.spendingPasses(this.passId);
    if (pass.voucherId === ZeroHash) throw new Error("This pass was never created on X Layer.");
    const voucher = await this.vault.vouchers(pass.voucherId);
    const campaign = await this.vault.getCampaign(voucher.campaignId);
    let token = { symbol: "OKB", decimals: 18 };
    if (campaign.asset !== ZeroAddress) {
      const contract = new Contract(campaign.asset, TOKEN_ABI, this.provider);
      const [symbol, decimals] = await Promise.all([contract.symbol(), contract.decimals()]);
      token = { symbol: symbol.replace(/[^\x21-\x7e]/g, "").slice(0, 16) || "TOKEN", decimals: Number(decimals) };
    }
    const unspent = pass.maxAmount - pass.spent;
    const now = Date.now() / 1000;
    let problem = "";
    if (!pass.active) problem = "The owner switched this pass off.";
    else if (Number(pass.expiresAt) <= now) problem = "This pass has expired.";
    else if (pass.uses >= pass.maxUses) problem = "This pass has no payments left.";
    else if (!voucher.active || voucher.cancelled) problem = "The voucher behind this pass was cancelled.";
    else if (campaign.frozen) problem = WHY.CampaignFrozen;
    const left = problem ? 0n : voucher.balance < unspent ? voucher.balance : unspent;
    return { pass, campaign, token, problem, left };
  }

  /** What the pass can still do, in plain values an agent can reason about. */
  async allowance() {
    const { pass, campaign, token, problem, left } = await this.#load();
    return {
      usable: !problem,
      ...(problem && { problem }),
      canStillSpend: formatUnits(left, token.decimals),
      spent: formatUnits(pass.spent, token.decimals),
      limit: formatUnits(pass.maxAmount, token.decimals),
      token: token.symbol,
      paymentsLeft: Number(pass.maxUses - pass.uses),
      expires: new Date(Number(pass.expiresAt) * 1000).toISOString(),
      campaign: { number: String(campaign.id), title: campaign.title },
      onlyShop: pass.merchantLimit === ZeroAddress ? null : pass.merchantLimit,
      anyShop: pass.merchantLimit === ZeroAddress && campaign.openMerchants,
    };
  }

  /** Reads a shop's payment link and says whether this pass could pay it. Spends nothing. */
  async readBill(link) {
    const bill = readPayLink(link, this.vaultAddress);
    if (!bill) throw new Error("That isn't a SigilPay payment link.");
    const loaded = await this.#load();
    return {
      shopName: bill.merchantName,
      shop: bill.merchantAddr,
      amount: formatUnits(bill.amount, loaded.token.decimals),
      token: loaded.token.symbol,
      expires: new Date(bill.deadline * 1000).toISOString(),
      problem: (await this.#refuse(loaded, { ...bill, merchant: bill.merchantAddr, units: BigInt(bill.amount) })) || null,
    };
  }

  /** Why a payment can't be made, or "" if nothing stands in its way. */
  async #refuse({ pass, campaign, token, problem, left }, { merchant, units, campaignId, deadline, wrongVault }) {
    if (wrongVault) return "This link is for a different SigilPay deployment.";
    if (problem) return problem;
    if (campaignId && campaignId !== String(campaign.id)) return "This bill is for a campaign this pass can't spend from.";
    if (deadline && deadline <= Date.now() / 1000) return "This bill has expired.";
    if (pass.merchantLimit !== ZeroAddress && pass.merchantLimit !== merchant) return "This pass only works at one shop, and this isn't it.";
    if (!campaign.openMerchants && !(await this.vault.approvedMerchant(campaign.id, merchant))) return WHY.MerchantNotApproved;
    if (units > left) return `That's more than the ${formatUnits(left, token.decimals)} ${token.symbol} this pass can still spend.`;
    return "";
  }

  /**
   * Pays a shop, either from a payment link or to an address with an amount. Payments run one at a
   * time, because each signature counts the payments before it.
   */
  pay(request) {
    const run = this.#queue.then(() => this.#pay(request));
    this.#queue = run.catch(() => {});
    return run;
  }

  async #pay({ link, shop, amount }) {
    const loaded = await this.#load();
    let bill;
    if (link) {
      const found = readPayLink(link, this.vaultAddress);
      if (!found) throw new Error("That isn't a SigilPay payment link.");
      bill = { ...found, merchant: found.merchantAddr, units: BigInt(found.amount) };
    } else {
      const merchant = readAddress(shop);
      if (!merchant || merchant === ZeroAddress) throw new Error("That isn't a valid shop address.");
      let units = 0n;
      try {
        units = parseUnits(String(amount).trim(), loaded.token.decimals);
      } catch {
        // Falls through to the message below.
      }
      if (units <= 0n) throw new Error("Give an amount above 0.");
      bill = { merchant, units, billId: hexlify(randomBytes(32)), deadline: Math.floor(Date.now() / 1000) + TEN_MINUTES };
    }
    const no = await this.#refuse(loaded, bill);
    if (no) throw new Error(no);

    const { merchant, units, billId, deadline } = bill;
    const digest = computePassRedeemDigest({
      vaultAddress: this.vaultAddress,
      passId: this.passId,
      merchant,
      amount: units,
      billId,
      uses: loaded.pass.uses,
      deadline,
    });
    const { signatureHex } = signMLDSA65(digest, this.#secretKey);
    const args = [this.passId, merchant, units, billId, deadline, this.publicKeyHex, signatureHex];
    const hash = await this.#relay(vaultAbi.encodeFunctionData("redeemWithPass", args));
    const receipt = await this.provider.waitForTransaction(hash, 1, 90_000).catch(() => null);
    const details = `${EXPLORER}/${hash}`;
    if (!receipt) throw new Error(`X Layer is taking a while. Don't pay again until you've checked ${details}`);
    if (receipt.status !== 1) throw new Error(`X Layer refused the payment. See ${details}`);
    return { paid: formatUnits(units, loaded.token.decimals), token: loaded.token.symbol, shop: merchant, transaction: hash, details };
  }

  async #relay(data) {
    let res;
    try {
      res = await fetch(this.relay, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ to: this.vaultAddress, data }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new Error("The relayer didn't answer. Check the allowance before you try again, in case the payment went through.");
    }
    const answer = await res.json().catch(() => ({}));
    if (!res.ok || !answer.hash) throw new Error(WHY[answer.code] || answer.error || "The relayer refused the payment.");
    return answer.hash;
  }
}
