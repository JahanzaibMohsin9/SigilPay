import { getBytes, hexlify } from "ethers";
import { t } from "./i18n.js";
import { generateSLHDSA128s, keyFingerprint, signSLHDSA128s } from "./pq.js";

let worker = null;
let nextId = 0;
const waiting = new Map();

function getWorker() {
  if (worker || typeof Worker === "undefined") return worker;
  worker = new Worker(new URL("./slh.worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) job?.reject(new Error(data.error));
    else job?.resolve(data.result);
  };
  worker.onerror = () => {
    waiting.forEach((job) => job.reject(new Error(t("Signing stopped. Reload the page and try again."))));
    waiting.clear();
    worker = null;
  };
  return worker;
}

function run(payload) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    getWorker().postMessage({ id, ...payload });
  });
}

/** Same result as generateSLHDSA128s, computed off the main thread. */
export async function generateSLHAsync(seed = undefined) {
  if (!getWorker()) return generateSLHDSA128s(seed);
  const kp = await run({ op: "keygen", seed });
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

/** Same result as signSLHDSA128s, computed off the main thread. */
export async function signSLHAsync(digest, secretKey) {
  if (!getWorker()) return signSLHDSA128s(digest, secretKey);
  const msg = typeof digest === "string" ? getBytes(digest) : digest;
  const signature = await run({ op: "sign", msg, secretKey });
  return { signature, signatureHex: hexlify(signature) };
}
