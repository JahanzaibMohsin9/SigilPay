import { getBytes, hexlify } from "ethers";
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

export function importGuardianKeys(text) {
  try {
    const file = JSON.parse(text);
    if (file.kind !== "guardian-keys" || file.everyday.length !== 3 || file.cold.length !== 3) throw new Error("wrong file");
    return { ml: file.everyday.map((x) => revive(x, 1952)), slh: file.cold.map((x) => revive(x, 32)) };
  } catch {
    throw new Error(t("That file couldn't be used. Choose a guardian key file."));
  }
}

/** Signs with two keys, in the order the contract expects. */
export async function signPair(keys, picked, digest, sign) {
  const [a, b] = picked.slice(0, 2).map((i) => keys[i]);
  const [sigA, sigB] = [await sign(digest, a.secretKey), await sign(digest, b.secretKey)];
  return { pkA: a.publicKeyHex, sigA: sigA.signatureHex, pkB: b.publicKeyHex, sigB: sigB.signatureHex };
}
