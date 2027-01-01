import { getBytes, hexlify, keccak256 } from "ethers";
import { generateMLDSA65, keyFingerprint } from "./pq.js";
import { generateSLHAsync } from "./slhAsync.js";
import { t } from "./i18n.js";

/** Three everyday and three cold keys for one campaign. */
export async function createGuardianKeys() {
  const slh = await Promise.all([generateSLHAsync(), generateSLHAsync(), generateSLHAsync()]);
  return { ml: [generateMLDSA65(), generateMLDSA65(), generateMLDSA65()], slh };
}

const plain = (key) => ({ publicKey: hexlify(key.publicKey), secretKey: hexlify(key.secretKey) });

export function exportGuardianKeys(keys) {
  return JSON.stringify(
    { protocol: "SigilPay", kind: "guardian-keys", version: 1, everyday: keys.ml.map(plain), cold: keys.slh.map(plain) },
    null,
    2
  );
}

function revive({ publicKey, secretKey }, pkLength) {
  const pk = getBytes(publicKey);
  if (pk.length !== pkLength) throw new Error("wrong length");
  return { publicKey: pk, secretKey: getBytes(secretKey), publicKeyHex: publicKey, fingerprint: keyFingerprint(pk) };
}

/** One everyday and one cold key for a person who guards a campaign with two others. */
export async function createMyKeys() {
  return { ml: [generateMLDSA65()], slh: [await generateSLHAsync()] };
}

/** Opens a file with all six keys, or with the two that belong to one person. */
export function importGuardianKeys(text) {
  try {
    const file = JSON.parse(text);
    const sizes = [file.everyday.length, file.cold.length].join();
    if (file.kind !== "guardian-keys" || !["3,3", "1,1"].includes(sizes)) throw new Error("wrong file");
    return { ml: file.everyday.map((x) => revive(x, 1952)), slh: file.cold.map((x) => revive(x, 32)) };
  } catch {
    throw new Error(t("That file couldn't be used. Choose a guardian key file."));
  }
}

const CODE = /^SIGIL-([0-9a-f]{64})-([0-9a-f]{64})-([0-9a-f]{6})$/i;
const checksum = (ml, slh) => keccak256(`0x${ml}${slh}`.toLowerCase()).slice(2, 8);

/** What a guardian sends the campaign's creator. It names their two keys and gives nothing away. */
export function guardianCode({ ml, slh }) {
  const [a, b] = [ml[0].fingerprint.slice(2), slh[0].fingerprint.slice(2)];
  return `SIGIL-${a}-${b}-${checksum(a, b)}`;
}

/** Reads a guardian code, or returns null if it's wrong or mistyped. */
export function readGuardianCode(text) {
  const [, ml, slh, check] = CODE.exec(String(text).trim()) || [];
  if (!ml || checksum(ml, slh) !== check.toLowerCase()) return null;
  return { ml: `0x${ml.toLowerCase()}`, slh: `0x${slh.toLowerCase()}` };
}

/** Puts two signatures in the shape the contract expects. */
export const pairOf = ([a, b]) => ({ pkA: a.publicKeyHex, sigA: a.signatureHex, pkB: b.publicKeyHex, sigB: b.signatureHex });

/** Signs with two keys, in the order the contract expects. */
export async function signPair(keys, picked, digest, sign) {
  const signed = [];
  for (const i of picked.slice(0, 2)) {
    signed.push({ publicKeyHex: keys[i].publicKeyHex, signatureHex: (await sign(digest, keys[i].secretKey)).signatureHex });
  }
  return pairOf(signed);
}
