/**
 * What guardians can do, and how two people on different devices approve it together. One of them
 * sends a link that says what to approve. The other signs it with their own key file and sends the
 * approval back as text. Neither ever sees the other's key.
 */
import { ZeroAddress, ZeroHash, concat, decodeBase64, encodeBase64, hexlify, isHexString, solidityPackedKeccak256, toUtf8Bytes, toUtf8String } from "ethers";
import { keyFingerprint, verifyMLDSA65Local, verifySLHDSA128sLocal } from "./pq.js";
import { computeGuardianDigest } from "./contracts.js";
import { DEPLOYED, readAddress } from "./xlayer.js";
import { t } from "./i18n.js";

const packed = solidityPackedKeccak256;
const shop = (value) => {
  const address = readAddress(value);
  return address && address !== ZeroAddress ? address : "";
};
const hash32 = (value) => (isHexString(value, 32) ? value : "");

/** `tier` is the kind of key that has to sign: everyday ("ml") or cold ("slh"). */
const ACTIONS = {
  approve: {
    tier: "ml",
    read: shop,
    call: (target) => ["guardianSetMerchant", [target, true], packed(["string", "address", "bool"], ["SET_MERCHANT", target, true])],
    say: (target) => t("Approve the shop {target}", { target }),
  },
  remove: {
    tier: "ml",
    read: shop,
    call: (target) => ["guardianSetMerchant", [target, false], packed(["string", "address", "bool"], ["SET_MERCHANT", target, false])],
    say: (target) => t("Remove the shop {target}", { target }),
  },
  cancel: {
    tier: "ml",
    read: hash32,
    call: (target) => ["guardianCancelVoucher", [target], packed(["string", "bytes32"], ["CANCEL_VOUCHER", target])],
    say: (target) => t("Cancel the voucher {target} and return its money to the pool", { target }),
  },
  round: {
    tier: "ml",
    read: hash32,
    call: (target) => ["guardianAdvanceRound", [target], packed(["string", "bytes32"], ["ADVANCE_ROUND", target])],
    say: (target) =>
      target === ZeroHash
        ? t("Start a new round where anyone with the link can claim again")
        : t("Start a new round with the recipient list {target}", { target }),
  },
  freeze: {
    tier: "slh",
    read: () => "-",
    call: () => ["coldSetFrozen", [true], packed(["string", "bool"], ["COLD_SET_FROZEN", true])],
    say: () => t("Freeze the campaign, so nobody can claim or pay"),
  },
  reopen: {
    tier: "slh",
    read: () => "-",
    call: () => ["coldSetFrozen", [false], packed(["string", "bool"], ["COLD_SET_FROZEN", false])],
    say: () => t("Reopen the campaign"),
  },
  replace: {
    tier: "slh",
    read: (value) => {
      const keys = String(value).split(",");
      return keys.length === 3 && keys.every((key) => isHexString(key, 32) && key !== ZeroHash) && new Set(keys).size === 3 ? keys.join(",") : "";
    },
    call: (target) => {
      const keys = target.split(",");
      return [
        "coldRotateMlDsaGuardians",
        [keys],
        packed(["string", "bytes32", "bytes32", "bytes32"], ["COLD_ROTATE_MLDSA", ...keys]),
      ];
    },
    say: (target) => t("Replace the three everyday keys with {target}", { target: target.split(",").map((key) => key.slice(0, 18)).join(", ") }),
  },
};

/** Everything needed to sign and send an action, or null if `target` doesn't fit it. */
export function guardianAction(job, target = "") {
  const action = Object.hasOwn(ACTIONS, job) ? ACTIONS[job] : null;
  const value = action?.read(target);
  if (!value) return null;
  const [call, args, actionHash] = action.call(value);
  return { job, target: value, tier: action.tier, call, args, actionHash, text: action.say(value) };
}

const vaultTag = () => DEPLOYED.vaultAddress.slice(2, 10).toLowerCase();
const toUrlText = (bytes) => encodeBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromUrlText = (text) => {
  const plain = text.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
  return decodeBase64(plain + "=".repeat((4 - (plain.length % 4)) % 4));
};
const toText = (value) => toUrlText(toUtf8Bytes(JSON.stringify(value)));
const fromText = (text) => JSON.parse(toUtf8String(fromUrlText(text)));

/** How long a public key is for each kind of guardian. The signature is whatever follows it. */
const KEY_BYTES = { ml: 1952, slh: 32 };

/** A link that asks another guardian to approve something. */
export const askLink = (origin, { campaignId, nonce, job, target }) =>
  `${origin}/?tab=guardians#ask=${toText({ at: vaultTag(), c: String(campaignId), n: String(nonce), j: job, x: target })}`;

/** Reads a request out of a link. Returns null if it isn't one, or is for another deployment. */
export function readAsk(text) {
  try {
    const { at, c, n, j, x } = fromText(new URLSearchParams(String(text).split("#")[1]).get("ask"));
    const action = guardianAction(j, x);
    if (!action || at !== vaultTag() || !/^\d{1,18}$/.test(c) || !/^\d{1,19}$/.test(n)) return null;
    return { campaignId: c, nonce: n, ...action };
  } catch {
    return null;
  }
}

export const askDigest = ({ campaignId, nonce, actionHash }) =>
  computeGuardianDigest({ vaultAddress: DEPLOYED.vaultAddress, campaignId, nonce, actionHash });

/** One guardian's signature, as text they can send back. It's useless for any other action. */
export const approvalText = ({ campaignId, nonce, job, target }, { publicKeyHex }, signatureHex) =>
  `SIGILPAY-APPROVAL.${toText({ c: String(campaignId), n: String(nonce), j: job, x: target })}.${toUrlText(concat([publicKeyHex, signatureHex]))}`;

/**
 * Checks an approval that came back against what was asked and who may sign. Returns the key and
 * signature, or throws with a reason that's ready to show.
 */
export function readApproval(text, ask, allowed) {
  let found;
  let proof;
  try {
    const [, about, signed] = /^SIGILPAY-APPROVAL\.([^.]+)\.([^.]+)$/.exec(String(text).trim());
    found = fromText(about);
    proof = fromUrlText(signed);
  } catch {
    throw new Error(t("That isn't an approval. Paste the whole text the other guardian sent."));
  }
  if (found.c !== String(ask.campaignId) || found.j !== ask.job || found.x !== ask.target) {
    throw new Error(t("That approval is for something else."));
  }
  if (found.n !== String(ask.nonce)) throw new Error(t("That approval is out of date. Send a new link."));
  const key = proof.slice(0, KEY_BYTES[ask.tier]);
  const signature = proof.slice(KEY_BYTES[ask.tier]);
  let fingerprint = "";
  let good = false;
  try {
    fingerprint = keyFingerprint(key);
    const digest = askDigest(ask);
    good = ask.tier === "ml" ? verifyMLDSA65Local(key, signature, digest) : verifySLHDSA128sLocal(key, digest, signature);
  } catch {
    // Falls through to the message below.
  }
  if (!good) throw new Error(t("The signature in that approval is wrong."));
  if (!allowed.includes(fingerprint)) throw new Error(t("Those keys aren't guardians of this campaign."));
  return { publicKeyHex: hexlify(key), signatureHex: hexlify(signature), fingerprint };
}
