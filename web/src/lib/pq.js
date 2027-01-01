import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { keccak256, hexlify, getBytes, concat, toUtf8Bytes } from "ethers";
import { storage } from "./storage.js";

export const PQ_CONSTANTS = {
  ML_DSA_65_PK_LEN: 1952,
  ML_DSA_65_SIG_LEN: 3309,
  SLH_DSA_PK_LEN: 32,
  SLH_DSA_SIG_LEN: 7856,
};

export const IDENTITY_KEY = "sigilpay.pq.identity.v1";

export function keyFingerprint(publicKeyBytes) {
  return keccak256(publicKeyBytes);
}

export function generateMLDSA65(seed32 = undefined) {
  const kp = seed32 ? ml_dsa65.keygen(seed32) : ml_dsa65.keygen();
  return {
    scheme: "ML-DSA-65",
    standard: "NIST FIPS 204",
    publicKey: kp.publicKey,
    secretKey: kp.secretKey,
    publicKeyHex: hexlify(kp.publicKey),
    secretKeyHex: hexlify(kp.secretKey),
    fingerprint: keyFingerprint(kp.publicKey),
  };
}

export function signMLDSA65(digestHexOrBytes, secretKeyBytes) {
  const msg = typeof digestHexOrBytes === "string" ? getBytes(digestHexOrBytes) : digestHexOrBytes;
  const sig = ml_dsa65.sign(msg, secretKeyBytes);
  return { signature: sig, signatureHex: hexlify(sig) };
}

export function verifyMLDSA65Local(publicKeyBytes, signatureBytes, digestHexOrBytes) {
  try {
    const msg = typeof digestHexOrBytes === "string" ? getBytes(digestHexOrBytes) : digestHexOrBytes;
    return ml_dsa65.verify(signatureBytes, msg, publicKeyBytes);
  } catch {
    return false;
  }
}

export function encodeMLDSA65Calldata(publicKeyBytes, signatureBytes, digestHexOrBytes) {
  const msg = typeof digestHexOrBytes === "string" ? getBytes(digestHexOrBytes) : digestHexOrBytes;
  return concat([publicKeyBytes, signatureBytes, msg]);
}

export function generateSLHDSA128s(seed48 = undefined) {
  const kp = seed48 ? slh_dsa_sha2_128s.keygen(seed48) : slh_dsa_sha2_128s.keygen();
  return {
    scheme: "SLH-DSA-SHA2-128s",
    standard: "NIST FIPS 205",
    publicKey: kp.publicKey,
    secretKey: kp.secretKey,
    publicKeyHex: hexlify(kp.publicKey),
    secretKeyHex: hexlify(kp.secretKey),
    fingerprint: keyFingerprint(kp.publicKey),
  };
}

export function signSLHDSA128s(digestHexOrBytes, secretKeyBytes) {
  const msg = typeof digestHexOrBytes === "string" ? getBytes(digestHexOrBytes) : digestHexOrBytes;
  const sig = slh_dsa_sha2_128s.sign(msg, secretKeyBytes);
  return { signature: sig, signatureHex: hexlify(sig) };
}

export function verifySLHDSA128sLocal(publicKeyBytes, digestHexOrBytes, signatureBytes) {
  try {
    const msg = typeof digestHexOrBytes === "string" ? getBytes(digestHexOrBytes) : digestHexOrBytes;
    return slh_dsa_sha2_128s.verify(signatureBytes, msg, publicKeyBytes);
  } catch {
    return false;
  }
}

export function encodeSLHDSACalldata(publicKeyBytes, digestHexOrBytes, signatureBytes) {
  const msg = typeof digestHexOrBytes === "string" ? getBytes(digestHexOrBytes) : digestHexOrBytes;
  return concat([publicKeyBytes, msg, signatureBytes]);
}

/** Rebuilds a key pair from saved hex. Throws if the two halves don't belong together. */
function reviveIdentity({ publicKeyHex, secretKeyHex, createdAt }) {
  const publicKey = getBytes(publicKeyHex);
  const secretKey = getBytes(secretKeyHex);
  const probe = getBytes(keccak256(toUtf8Bytes("SigilPay::KeyPairCheck")));
  if (publicKey.length !== PQ_CONSTANTS.ML_DSA_65_PK_LEN) throw new Error("Wrong ML-DSA-65 public key length.");
  if (!ml_dsa65.verify(ml_dsa65.sign(probe, secretKey), probe, publicKey)) throw new Error("The two keys don't match.");
  return {
    scheme: "ML-DSA-65",
    standard: "NIST FIPS 204",
    publicKey,
    secretKey,
    publicKeyHex,
    secretKeyHex,
    fingerprint: keyFingerprint(publicKey),
    createdAt: createdAt || Date.now(),
  };
}

const packIdentity = ({ publicKeyHex, secretKeyHex, createdAt }) => JSON.stringify({ publicKeyHex, secretKeyHex, createdAt });

/** Makes a key this browser's own. `kept` is false if the browser refused to store it. */
export function storeIdentity(identity) {
  return { ...identity, kept: storage.set(IDENTITY_KEY, packIdentity(identity)) };
}

export function loadOrCreateBrowserIdentity() {
  const raw = storage.get(IDENTITY_KEY);
  if (raw) {
    try {
      return { ...reviveIdentity(JSON.parse(raw)), kept: true };
    } catch {
      // Unreadable, but it may still be worth something to someone who can repair it.
      storage.set(`${IDENTITY_KEY}.damaged`, raw);
    }
  }
  return rotateBrowserIdentity();
}

export function rotateBrowserIdentity() {
  return storeIdentity({ ...generateMLDSA65(), createdAt: Date.now() });
}

const PENDING_KEY = "sigilpay.pq.pending.v1";

/**
 * Makes a replacement key for a pass and stores it before anything is sent, so closing the page
 * halfway through a key rotation can't lose it. `commitPendingIdentity` makes it the browser's key.
 */
export function createPendingIdentity() {
  // An earlier try may still land, so keep using its key instead of throwing it away.
  const earlier = readPending();
  if (earlier) return earlier;
  const fresh = { ...generateMLDSA65(), createdAt: Date.now() };
  storage.set(PENDING_KEY, packIdentity(fresh));
  return fresh;
}

function readPending() {
  try {
    return reviveIdentity(JSON.parse(storage.get(PENDING_KEY)));
  } catch {
    return null;
  }
}

export const pendingFingerprint = () => readPending()?.fingerprint || "";

/** Switches this browser to the replacement key. `fresh` covers a browser that couldn't store it. */
export function commitPendingIdentity(fresh = readPending()) {
  if (!fresh) return loadOrCreateBrowserIdentity();
  const identity = storeIdentity(fresh);
  storage.remove(PENDING_KEY);
  return identity;
}

export function exportIdentityBackup(identity) {
  return JSON.stringify(
    {
      protocol: "SigilPay",
      version: 1,
      scheme: identity.scheme,
      standard: identity.standard,
      fingerprint: identity.fingerprint,
      publicKeyHex: identity.publicKeyHex,
      secretKeyHex: identity.secretKeyHex,
      exportedAt: new Date().toISOString(),
    },
    null,
    2
  );
}

/** Reads a key file and checks that it works, without changing the key this browser uses. */
export function readIdentityBackup(jsonText) {
  const { publicKeyHex, secretKeyHex } = JSON.parse(jsonText) || {};
  return reviveIdentity({ publicKeyHex, secretKeyHex, createdAt: Date.now() });
}
