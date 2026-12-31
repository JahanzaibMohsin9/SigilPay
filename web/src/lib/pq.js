import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { keccak256, hexlify, getBytes, concat } from "ethers";

export const PQ_CONSTANTS = {
  ML_DSA_65_PK_LEN: 1952,
  ML_DSA_65_SIG_LEN: 3309,
  SLH_DSA_PK_LEN: 32,
  SLH_DSA_SIG_LEN: 7856,
};

const STORAGE_KEY = "sigilpay.pq.identity.v1";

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

export function loadOrCreateBrowserIdentity() {
  if (typeof localStorage !== "undefined") {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed.publicKeyHex && parsed.secretKeyHex) {
          const publicKey = getBytes(parsed.publicKeyHex);
          const secretKey = getBytes(parsed.secretKeyHex);
          return {
            scheme: "ML-DSA-65",
            standard: "NIST FIPS 204",
            publicKey,
            secretKey,
            publicKeyHex: parsed.publicKeyHex,
            secretKeyHex: parsed.secretKeyHex,
            fingerprint: keyFingerprint(publicKey),
            createdAt: parsed.createdAt || Date.now(),
          };
        }
      } catch {
        // Fall through and regenerate
      }
    }
  }
  const fresh = generateMLDSA65();
  const createdAt = Date.now();
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        publicKeyHex: fresh.publicKeyHex,
        secretKeyHex: fresh.secretKeyHex,
        createdAt,
      })
    );
  }
  return { ...fresh, createdAt };
}

export function rotateBrowserIdentity() {
  const fresh = generateMLDSA65();
  const createdAt = Date.now();
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        publicKeyHex: fresh.publicKeyHex,
        secretKeyHex: fresh.secretKeyHex,
        createdAt,
      })
    );
  }
  return { ...fresh, createdAt };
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
  localStorage.setItem(
    PENDING_KEY,
    JSON.stringify({ publicKeyHex: fresh.publicKeyHex, secretKeyHex: fresh.secretKeyHex, createdAt: fresh.createdAt })
  );
  return fresh;
}

function readPending() {
  try {
    const { publicKeyHex, secretKeyHex, createdAt } = JSON.parse(localStorage.getItem(PENDING_KEY));
    const publicKey = getBytes(publicKeyHex);
    return {
      scheme: "ML-DSA-65",
      standard: "NIST FIPS 204",
      publicKey,
      secretKey: getBytes(secretKeyHex),
      publicKeyHex,
      secretKeyHex,
      fingerprint: keyFingerprint(publicKey),
      createdAt,
    };
  } catch {
    return null;
  }
}

export const pendingFingerprint = () => readPending()?.fingerprint || "";

export function commitPendingIdentity() {
  const raw = localStorage.getItem(PENDING_KEY);
  if (raw) localStorage.setItem(STORAGE_KEY, raw);
  localStorage.removeItem(PENDING_KEY);
  return loadOrCreateBrowserIdentity();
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

export function importIdentityBackup(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!parsed?.publicKeyHex || !parsed?.secretKeyHex) {
    throw new Error("Invalid SigilPay backup file: missing publicKeyHex or secretKeyHex.");
  }
  const publicKey = getBytes(parsed.publicKeyHex);
  const secretKey = getBytes(parsed.secretKeyHex);
  if (publicKey.length !== PQ_CONSTANTS.ML_DSA_65_PK_LEN) {
    throw new Error(`Invalid ML-DSA-65 public key length: expected 1952 bytes, got ${publicKey.length}.`);
  }
  const fingerprint = keyFingerprint(publicKey);
  const createdAt = Date.now();
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        publicKeyHex: parsed.publicKeyHex,
        secretKeyHex: parsed.secretKeyHex,
        createdAt,
      })
    );
  }
  return {
    scheme: "ML-DSA-65",
    standard: "NIST FIPS 204",
    publicKey,
    secretKey,
    publicKeyHex: parsed.publicKeyHex,
    secretKeyHex: parsed.secretKeyHex,
    fingerprint,
    createdAt,
  };
}
