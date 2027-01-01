import {
  BrowserProvider,
  Contract,
  Interface,
  JsonRpcProvider,
  ZeroAddress,
  ZeroHash,
  concat,
  formatUnits,
  getAddress,
  isHexString,
  keccak256,
  randomBytes,
  solidityPacked,
  toUtf8Bytes,
} from "ethers";
import { ANY_ORDER, SIGIL_SBT_ABI, SIGIL_VAULT_ABI, computeRedeemDigest, computeVoucherId } from "./contracts.js";
import { signMLDSA65 } from "./pq.js";
import { DEPLOYED, XLAYER_MAINNET } from "./xlayer.js";
import { k, t } from "./i18n.js";
import { savedList, storage } from "./storage.js";

/** True once the contracts are deployed and their addresses are set at build time. */
export const LIVE = Boolean(DEPLOYED.vaultAddress && DEPLOYED.sbtAddress);

const RELAYED = new Set([
  "claimVoucher",
  "claimAmount",
  "redeemVoucher",
  "batchRedeemVouchers",
  "settleBills",
  "redeemWithPass",
  "grantSpendingPass",
  "revokeSpendingPass",
  "recoverVouchers",
  "mintWithProof",
  "linkWallet",
  "setRecoveryKey",
  "rotateKeyWithSLHDSA",
]);

const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
];

const interfaces = { vault: new Interface(SIGIL_VAULT_ABI), sbt: new Interface(SIGIL_SBT_ABI) };
const addresses = { vault: DEPLOYED.vaultAddress, sbt: DEPLOYED.sbtAddress };

let provider;
export function rpc() {
  // X Layer's RPC refuses larger batches.
  provider ??= new JsonRpcProvider(XLAYER_MAINNET.rpcUrl, XLAYER_MAINNET.chainId, { staticNetwork: true, batchMaxCount: 10 });
  return provider;
}

export const read = {
  get vault() {
    return new Contract(addresses.vault, SIGIL_VAULT_ABI, rpc());
  },
  get sbt() {
    return new Contract(addresses.sbt, SIGIL_SBT_ABI, rpc());
  },
};

/**
 * A stable address for someone without a wallet, worked out from their key. Nobody holds a
 * private key for it, which is fine: a SigilPass is controlled by the ML-DSA-65 key, and
 * linkWallet moves it to a real wallet later.
 */
export function browserAddress(fingerprint) {
  const hash = keccak256(solidityPacked(["string", "bytes32"], ["SIGILPAY_BROWSER_OWNER_V1", fingerprint]));
  return getAddress(`0x${hash.slice(-40)}`);
}

const REASONS = {
  CampaignNotFound: k("That campaign doesn't exist."),
  CampaignFrozen: k("The cold guardians have frozen this campaign."),
  CampaignExpired: k("This campaign has ended."),
  CampaignNotExpired: k("This campaign hasn't ended yet."),
  InvalidAccessCode: k("That access code is wrong."),
  InvalidMerkleProof: k("This link isn't on the campaign's list."),
  NullifierAlreadyUsed: k("This voucher has already been claimed."),
  InsufficientPoolBalance: k("Every voucher in this campaign has been claimed."),
  VoucherInactive: k("This key has no active voucher here. Claim one first."),
  InsufficientVoucherBalance: k("The voucher doesn't have enough left."),
  MerchantNotApproved: k("This campaign hasn't approved that shop."),
  BillAlreadySettled: k("That bill has already been paid."),
  BillExpired: k("That bill has expired."),
  InvalidNonce: k("The voucher was used since this was signed. Create it again."),
  InvalidMLDSASignature: k("X Layer refused the signature."),
  InvalidMLDSAProof: k("X Layer refused the signature."),
  InvalidSLHDSAProof: k("X Layer refused the recovery key's signature."),
  InvalidSLHDSASignature: k("X Layer refused a cold key's signature."),
  UnauthorizedGuardian: k("Those keys aren't guardians of this campaign."),
  PassInactive: k("That pass has been cancelled."),
  PassExpired: k("That pass has expired."),
  PassLimitExceeded: k("That would go over the pass's limit."),
  PassMerchantMismatch: k("That pass is for a different shop."),
  AlreadyHasPass: k("That address already has a SigilPass."),
  KeyAlreadyBound: k("This key already has a SigilPass."),
  KeyRetired: k("This key was replaced and can't be used again."),
  RecoveryAlreadySet: k("This pass already has a paper backup."),
  NoRecoveryKey: k("This pass has no paper backup."),
  WrongRecoveryKey: k("That recovery code belongs to a different pass."),
  TokenDoesNotExist: k("This key doesn't have a SigilPass yet."),
  SelfLinkOnly: k("That address only accepts a pass it links itself."),
  CampaignAlreadyRefunded: k("The unclaimed money has already been returned."),
  NothingToRefund: k("There's no unclaimed money to return."),
  TokenTransferFailed: k("The token refused the transfer."),
  NotAToken: k("There's no token at that address on X Layer."),
  TooManySponsors: k("This campaign can't take any more sponsors."),
  CampaignNumberTaken: k("Another campaign launched at the same moment. Nothing was spent. Try again."),
  KeyNotReplaced: k("That key hasn't been replaced, so there's nothing to move."),
  NOTHING_PAID: k("None of these bills can be paid any more."),
  RATE_LIMITED: k("Too many requests. Wait a while and try again."),
  OUT_OF_FUNDS: k("The free relayer is out of gas money. Connect a wallet to send this yourself."),
  GAS_PRICE_HIGH: k("Gas is unusually expensive. Try again later."),
  DISABLED: k("The free relayer is off. Connect a wallet to send this yourself."),
  UPSTREAM: k("X Layer didn't answer. Try again."),
};

/** What a custom error's first four bytes mean, in words. */
export function reasonFor(selector) {
  const name = interfaces.vault.getError(selector)?.name ?? "";
  return { code: name, message: REASONS[name] ? t(REASONS[name]) : t("X Layer refused it.") };
}

function revertReason(err) {
  const data = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
  const hex = typeof data === "string" ? data : data?.data;
  if (!isHexString(hex) || hex.length < 10) return "";
  for (const abi of Object.values(interfaces)) {
    try {
      const parsed = abi.parseError(hex);
      if (parsed) return parsed.name;
    } catch {
      // Not in this ABI.
    }
  }
  return "";
}

/** Error thrown by `send`, with a message that's ready to show. */
export class SendError extends Error {
  constructor(code, fallback) {
    super(REASONS[code] ? t(REASONS[code]) : fallback || t("The transaction failed. Nothing was changed."));
    this.code = code;
  }
}

export function explain(err) {
  if (err instanceof SendError) return err;
  if (err?.code === "ACTION_REJECTED" || err?.info?.error?.code === 4001 || err?.code === 4001) {
    return new SendError("", t("You turned down the transaction in your wallet."));
  }
  if (err?.code === "INSUFFICIENT_FUNDS") return new SendError("", t("Your wallet doesn't have enough OKB for this."));
  if (["NETWORK_ERROR", "SERVER_ERROR", "TIMEOUT"].includes(err?.code)) return new SendError("UPSTREAM");
  const reason = revertReason(err);
  return reason ? new SendError(reason) : err;
}

async function viaRelay(to, data) {
  let res;
  try {
    res = await fetch("/api/relay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to, data }),
    });
  } catch {
    throw new SendError("", t("The relayer couldn't be reached. Check your connection and try again."));
  }
  const answer = await res.json().catch(() => ({}));
  if (!res.ok || !answer.hash) throw new SendError(answer.code || "UPSTREAM", answer.error);
  return answer.hash;
}

/**
 * Sends a contract call from the connected wallet. Without a wallet, or with one that holds no
 * OKB for gas, it goes through the free relayer if the relayer covers that call. Calls `onHash`
 * as soon as there is a transaction to link to, and resolves once it is in a block.
 */
export async function send({ contract, call, args, wallet, value = 0n, onHash }) {
  const to = addresses[contract];
  const data = interfaces[contract].encodeFunctionData(call, args);
  let hash;
  try {
    const canRelay = RELAYED.has(call);
    const empty = wallet && canRelay && (await rpc().getBalance(wallet.address)) === 0n;
    if (wallet && !empty) {
      // A dry run first, so a call the contract would refuse never opens the wallet.
      await rpc().estimateGas({ from: wallet.address, to, data, value });
      const signer = await new BrowserProvider(wallet.provider, XLAYER_MAINNET.chainId).getSigner(wallet.address);
      hash = (await signer.sendTransaction({ to, data, value })).hash;
    } else if (canRelay) {
      hash = await viaRelay(to, data);
    } else {
      throw new SendError("", t("Connect a wallet to do this."));
    }
  } catch (err) {
    throw explain(err);
  }
  onHash?.(hash);
  const receipt = await rpc().waitForTransaction(hash, 1, 90_000).catch(() => null);
  if (!receipt) throw new SendError("", t("X Layer is taking a while. Follow the transaction link to see how it ends."));
  if (receipt.status !== 1) throw new SendError("REVERTED");
  return { hash, receipt, gasUsed: receipt.gasUsed };
}

let version = 0;
/**
 * 1 for the first deployment, 2 for the one with bills in any order, partial batches and voucher
 * recovery. Answers 1 when it can't tell, because everything version 1 does still works on version 2.
 */
export async function vaultVersion() {
  if (version) return version;
  const key = `sigilpay.version.${addresses.vault.toLowerCase()}`;
  const saved = Number(storage.get(key));
  if (saved > 1) return (version = saved);
  try {
    version = Number(await read.vault.VERSION());
    storage.set(key, String(version));
  } catch (err) {
    // The first vault has no such function. Anything else is a connection problem, so ask again later.
    if (err.code === "CALL_EXCEPTION" || err.code === "BAD_DATA") version = 1;
  }
  return version || 1;
}

const assetCache = new Map();
export async function assetInfo(asset) {
  if (asset === ZeroAddress) return { symbol: "OKB", decimals: 18 };
  if (!assetCache.has(asset)) {
    const token = new Contract(asset, ERC20_ABI, rpc());
    const [symbol, decimals] = await Promise.all([token.symbol(), token.decimals()]);
    // Anyone can name a token anything, so keep it short and drop invisible characters.
    const name = symbol.replace(/[\p{C}\p{Z}]/gu, "").slice(0, 16) || "TOKEN";
    assetCache.set(asset, { symbol: name, decimals: Number(decimals) });
  }
  return assetCache.get(asset);
}

/**
 * What a creator needs to know about a token before funding a campaign with it. The balance and
 * allowance are only read when there's a wallet to read them for.
 */
export async function loadToken(asset, owner) {
  if ((await rpc().getCode(asset)) === "0x") throw new SendError("", t("There's no token at that address on X Layer."));
  const token = new Contract(asset, ERC20_ABI, rpc());
  let info;
  try {
    info = await assetInfo(asset);
  } catch {
    throw new SendError("", t("That contract doesn't work like an ERC-20 token."));
  }
  if (!owner) return { asset, ...info };
  const [balance, allowance] = await Promise.all([token.balanceOf(owner), token.allowance(owner, addresses.vault)]);
  return { asset, ...info, balance, allowance };
}

/** Lets the vault collect `amount` of a token from the wallet, if it can't already. */
export async function approveToken(asset, amount, wallet) {
  const signer = await new BrowserProvider(wallet.provider, XLAYER_MAINNET.chainId).getSigner(wallet.address);
  const token = new Contract(asset, ERC20_ABI, signer);
  const allowed = () => token.allowance(wallet.address, addresses.vault);
  const already = await allowed();
  if (already >= amount) return;
  const approve = async (units) => rpc().waitForTransaction((await token.approve(addresses.vault, units)).hash, 1, 90_000);
  try {
    // Some tokens, USDT among them on other chains, only change an approval after it's been zero.
    const blocked = already > 0n && (await token.approve.estimateGas(addresses.vault, amount).then(() => false, () => true));
    if (blocked) await approve(0n);
    await approve(amount);
  } catch (err) {
    throw explain(err);
  }
  // Wallets let people lower the amount before they sign.
  if ((await allowed()) < amount) throw new SendError("", t("You approved less than the campaign needs. Approve the full amount."));
}

export async function loadCampaign(campaignId) {
  let c;
  try {
    c = await read.vault.getCampaign(campaignId);
  } catch (err) {
    throw explain(err);
  }
  const { symbol, decimals } = await assetInfo(c.asset);
  return {
    id: c.id,
    creator: c.creator,
    asset: c.asset,
    symbol,
    decimals,
    voucherAmount: c.voucherAmount,
    expiresAt: Number(c.expiresAt),
    round: Number(c.round),
    openMerchants: c.openMerchants,
    frozen: c.frozen,
    refunded: c.refunded,
    isPrivate: c.merkleRoot !== ZeroHash,
    merkleRoot: c.merkleRoot,
    needsCode: c.accessCodeHash !== ZeroHash,
    guardianNonce: c.guardianNonce,
    mlDsaGuardians: [...c.mlDsaGuardians],
    slhDsaColdGuardians: [...c.slhDsaColdGuardians],
    totalFunded: c.totalFunded,
    unclaimedBalance: c.unclaimedBalance,
    totalHeldInVouchers: c.totalHeldInVouchers,
    totalPaidToMerchants: c.totalPaidToMerchants,
    totalFeesCollected: c.totalFeesCollected,
    totalRefunded: c.totalRefunded,
    claimCount: Number(c.claimCount),
    redemptionCount: Number(c.redemptionCount),
    vouchersLeft: Number(c.unclaimedBalance / c.voucherAmount),
    title: c.title,
  };
}

export async function loadVoucher(campaignId, fingerprint) {
  const voucherId = computeVoucherId(campaignId, fingerprint);
  const v = await read.vault.vouchers(voucherId);
  return { voucherId, balance: v.balance, nonce: v.nonce, active: v.active && !v.cancelled, owner: v.owner };
}

/** How many of the newest campaigns to look through for a key's vouchers. */
const LOOK_BACK = 400;

/** Every open voucher a key holds, newest campaign first, each with its campaign. */
export async function loadVouchersOf(fingerprint) {
  const last = Number(await read.vault.nextCampaignId()) - 1;
  const first = Math.max(1, last - LOOK_BACK + 1);
  if (last < 1) return [];
  let held;
  if ((await vaultVersion()) >= 2) {
    held = (await read.vault.vouchersOfKey(fingerprint, first, last - first + 1)).map((v, i) => ({
      campaignId: first + i,
      voucherId: computeVoucherId(first + i, fingerprint),
      balance: v.balance,
      nonce: v.nonce,
      active: v.active,
    }));
  } else {
    const ids = Array.from({ length: Math.min(40, last) }, (_, i) => last - i);
    held = await Promise.all(ids.map(async (id) => ({ campaignId: id, ...(await loadVoucher(id, fingerprint)) })));
  }
  const open = held.filter((v) => v.active).sort((a, b) => b.campaignId - a.campaignId);
  return Promise.all(open.map(async (v) => ({ ...v, campaign: await loadCampaign(v.campaignId) })));
}

/** Whether the vault has paid this bill. Version 1 counted bill numbers across all vouchers. */
export async function billPaid(voucherId, billId) {
  return (await vaultVersion()) >= 2
    ? read.vault["billSettled(bytes32,bytes32)"](voucherId, billId)
    : read.vault["billSettled(bytes32)"](billId);
}

/** Signs a bill with this browser's key. The result is what the vault, the relayer and a till expect. */
export function signBill(identity, { campaignId, merchant, amount, billId, nonce, deadline, vaultAddress = DEPLOYED.vaultAddress }) {
  const bill = {
    voucherId: computeVoucherId(campaignId, identity.fingerprint),
    merchant,
    amount: BigInt(amount),
    billId,
    nonce,
    deadline,
  };
  const digest = computeRedeemDigest({ vaultAddress, ...bill });
  return { ...bill, digest, mlDsaPubKey: identity.publicKeyHex, mlDsaSig: signMLDSA65(digest, identity.secretKey).signatureHex };
}

/** The nonce to sign a new bill with, where `waiting` bills are signed but not settled yet. */
export const nextNonce = (vault, voucher, waiting = 0) => (vault >= 2 ? ANY_ORDER : Number(voucher.nonce) + waiting);

// These match the names the contract draws on the card, so they stay in English.
export const TIERS = ["Citizen", "Verified merchant", "Guardian"];

/** The SigilPass bound to a key, or null if it has none. */
export async function loadPass(fingerprint) {
  const tokenId = await read.sbt.tokenOfKeyHash(fingerprint);
  return tokenId === 0n ? null : loadPassById(tokenId);
}

export async function loadPassById(tokenId) {
  const [data, owner, nonce, recoveryHash] = await Promise.all([
    read.sbt.passData(tokenId),
    read.sbt.ownerOf(tokenId).catch((err) => {
      throw explain(err);
    }),
    read.sbt.passNonce(tokenId),
    read.sbt.recoveryHashOf(tokenId),
  ]);
  return {
    tokenId,
    owner,
    nonce,
    keyHash: data.mlDsaKeyHash,
    txCount: Number(data.verifiedTxCount),
    tier: TIERS[Number(data.tier)],
    recoveryHash: recoveryHash === ZeroHash ? "" : recoveryHash,
  };
}

export async function loadSponsors(campaignId) {
  const sponsors = await read.vault.getCampaignSponsors(campaignId);
  return Promise.all(
    sponsors.map(async (sponsor) => ({ sponsor, amount: await read.vault.sponsorContribution(campaignId, sponsor) }))
  );
}

/** An amount in its token, without trailing zeros: 0.0015. */
export function amountText(units, decimals, places = 6) {
  const [whole, part = ""] = formatUnits(units, decimals).split(".");
  const cut = part.slice(0, places).replace(/0+$/, "");
  if (!cut && whole === "0" && units > 0n) return `<0.${"0".repeat(places - 1)}1`;
  return `${Number(whole).toLocaleString("en-US")}${cut ? `.${cut}` : ""}`;
}

/** A bill number nobody can guess. The vault pays each number once, so a guessed one could be used up first. */
export const billNumber = (code) => keccak256(concat([toUtf8Bytes(`SIGIL_BILL::${code}::`), randomBytes(16)]));

// ---- Campaigns this browser created ----

const CAMPAIGNS_KEY = "sigilpay.campaigns.v1";

export const savedCampaigns = () => savedList(CAMPAIGNS_KEY);

const others = (entry) => savedCampaigns().filter((c) => c.id !== entry.id || c.vault !== entry.vault);

/** Returns false if the browser refused to keep it. */
export const saveCampaign = (entry) => storage.set(CAMPAIGNS_KEY, JSON.stringify([entry, ...others(entry)]));

export const forgetCampaign = (entry) => storage.set(CAMPAIGNS_KEY, JSON.stringify(others(entry)));
