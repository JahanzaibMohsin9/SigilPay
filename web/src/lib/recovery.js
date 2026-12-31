import { concat, getBytes, keccak256, randomBytes, sha512, toUtf8Bytes } from "ethers";

/*
 * Paper backup codes.
 *
 * A code is 30 bytes: 24 random bytes, the pass number (4) and a checksum (2), written in
 * Crockford's base 32 as twelve groups of four. It deliberately isn't a list of words, so nobody
 * gets used to typing a wallet recovery phrase into a website.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 30;

const checksum = (body) => getBytes(keccak256(concat([toUtf8Bytes("SIGILPAY_RECOVERY_CHECK"), body]))).slice(0, 2);

export function encodeRecoveryCode(entropy, tokenId) {
  const id = BigInt(tokenId);
  if (entropy.length !== 24 || id < 0n || id > 0xffffffffn) throw new Error("Can't make a code for this pass.");
  const body = getBytes(concat([entropy, getBytes(`0x${id.toString(16).padStart(8, "0")}`)]));
  const bytes = getBytes(concat([body, checksum(body)]));
  let bits = BigInt(`0x${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`);
  let text = "";
  for (let i = 0; i < 48; i++) {
    text = ALPHABET[Number(bits & 31n)] + text;
    bits >>= 5n;
  }
  return text.match(/.{4}/g).join("-");
}

/** Reads a code back, forgiving spacing, case and the letters people mix up. Null if mistyped. */
export function decodeRecoveryCode(text) {
  const clean = String(text || "").toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== 48) return null;
  let bits = 0n;
  for (const char of clean) {
    const value = ALPHABET.indexOf(char);
    if (value < 0) return null;
    bits = (bits << 5n) | BigInt(value);
  }
  const bytes = getBytes(`0x${bits.toString(16).padStart(LENGTH * 2, "0")}`);
  const body = bytes.slice(0, 28);
  const check = checksum(body);
  if (check[0] !== bytes[28] || check[1] !== bytes[29]) return null;
  return {
    entropy: body.slice(0, 24),
    tokenId: BigInt(`0x${[...body.slice(24)].map((b) => b.toString(16).padStart(2, "0")).join("")}`),
  };
}

export const newRecoveryEntropy = () => randomBytes(24);

/** The 48-byte SLH-DSA key seed that a code stands for. */
export function recoverySeed(entropy) {
  return getBytes(sha512(concat([toUtf8Bytes("SIGILPAY_RECOVERY_SEED_V1"), entropy]))).slice(0, 48);
}
