import { ZeroHash, getBytes, parseUnits } from "ethers";
import { readIdentityBackup, signMLDSA65 } from "./pq.js";
import { computePassRedeemDigest } from "./contracts.js";
import { DEPLOYED } from "./xlayer.js";
import { loadCampaign, read, send } from "./live.js";
import { savedList, storage } from "./storage.js";

const STORE = "sigilpay.passes.v1";

export const savedPasses = () => savedList(STORE).filter((p) => p.vault === DEPLOYED.vaultAddress);

/** Returns false if the browser refused to keep the pass and its key. */
export const savePass = (entry) => storage.set(STORE, JSON.stringify([entry, ...savedList(STORE).filter((p) => p.id !== entry.id)]));

/** Everything a person or an AI agent needs to spend from a pass. Whoever has the file can use it. */
export const passFile = (p) =>
  JSON.stringify(
    {
      protocol: "SigilPay",
      kind: "spending-pass",
      version: 1,
      vault: p.vault,
      passId: p.id,
      publicKeyHex: p.publicKeyHex,
      secretKeyHex: p.secretKeyHex,
      relay: `${window.location.origin}/api/relay`,
    },
    null,
    2
  );

/** Reads a pass file someone handed over. Throws if it isn't one for this vault. */
export function readPassFile(json) {
  const { kind, vault, passId } = JSON.parse(json);
  if (kind !== "spending-pass" || vault !== DEPLOYED.vaultAddress) throw new Error("wrong file");
  const { publicKeyHex, secretKeyHex } = readIdentityBackup(json);
  return { id: passId, vault, publicKeyHex, secretKeyHex, given: true };
}

/** What the vault says about a saved pass, or null if it was never created there. */
export async function loadSpendingPass(saved) {
  const p = await read.vault.spendingPasses(saved.id);
  if (p.voucherId === ZeroHash) return null;
  const voucher = await read.vault.vouchers(p.voucherId);
  const { decimals, symbol } = await loadCampaign(voucher.campaignId);
  const expired = Number(p.expiresAt) <= Date.now() / 1000;
  const unspent = p.maxAmount - p.spent;
  return {
    ...saved,
    voucherId: p.voucherId,
    campaignId: String(voucher.campaignId),
    merchant: p.merchantLimit,
    decimals,
    symbol,
    maxAmount: p.maxAmount,
    spent: p.spent,
    maxUses: Number(p.maxUses),
    uses: Number(p.uses),
    expired,
    active: p.active && !expired && voucher.active,
    /** What it can still pay: its own limit, or the voucher's balance if that's lower. */
    left: p.uses >= p.maxUses ? 0n : voucher.balance < unspent ? voucher.balance : unspent,
  };
}

export async function payWithPass({ pass, merchant, amount, billId, deadline, wallet, onHash }) {
  const { uses } = await read.vault.spendingPasses(pass.id);
  const digest = computePassRedeemDigest({
    vaultAddress: DEPLOYED.vaultAddress,
    passId: pass.id,
    merchant,
    amount,
    billId,
    uses,
    deadline,
  });
  const { signatureHex } = signMLDSA65(digest, getBytes(pass.secretKeyHex));
  return send({
    contract: "vault",
    call: "redeemWithPass",
    args: [pass.id, merchant, amount, billId, deadline, pass.publicKeyHex, signatureHex],
    wallet,
    onHash,
  });
}

/** Parses a typed amount, or null if it isn't one. */
export function parseAmount(text, decimals) {
  try {
    const units = parseUnits(String(text).trim(), decimals);
    return units > 0n ? units : null;
  } catch {
    return null;
  }
}
