/** Shared by the scripts: the app's own digest builders and keys, plus deployment files. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ZeroAddress, ZeroHash, id, keccak256, solidityPackedKeccak256 } from "ethers";
import { buildMerkleTree, computeAmountLeaf, computeNullifier } from "../../web/src/lib/merkle.js";
import { signMLDSA65, signSLHDSA128s } from "../../web/src/lib/pq.js";

export * from "../../web/src/lib/contracts.js";
export { generateMLDSA65, generateSLHDSA128s, signMLDSA65, signSLHDSA128s } from "../../web/src/lib/pq.js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const RPC_URL = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
export const CHAIN_ID = 196;
export const EXPLORER = "https://www.oklink.com/x-layer";

/** One read-only JSON-RPC call, tried a few times because home connections drop. */
export async function rpc(method, params, tries = 4) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(RPC_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: attempt, method, params }),
        signal: AbortSignal.timeout(20_000),
      });
      const { result, error } = await res.json();
      if (error) throw Object.assign(new Error(error.message), { final: true });
      return result;
    } catch (err) {
      if (err.final || attempt >= tries) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}

/** The version of the contracts in this repository. Keep it in step with SigilVault.VERSION. */
export const VAULT_VERSION = 2;

/** The version of a vault onchain. The first one had no VERSION to ask for. */
export async function versionOf(vaultAddress) {
  if ((await rpc("eth_getCode", [vaultAddress, "latest"])) === "0x") return 0;
  try {
    return Number(await rpc("eth_call", [{ to: vaultAddress, data: id("VERSION()").slice(0, 10) }, "latest"]));
  } catch (err) {
    if (err.final) return 1;
    throw err;
  }
}

export const manifestPath = path.resolve(ROOT, process.env.DEPLOYMENT_FILE || "deployment.mainnet.json");
export const readManifest = () => (fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : {});
export const writeManifest = (data) => fs.writeFileSync(manifestPath, `${JSON.stringify(data, null, 2)}\n`);

export function artifact(name) {
  const file = path.join(ROOT, `contracts/out/${name}.sol/${name}.json`);
  if (!fs.existsSync(file)) throw new Error(`Build the contracts first: npm run contracts:build`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export const actions = {
  setMerchant: (merchant, approved) =>
    solidityPackedKeccak256(["string", "address", "bool"], ["SET_MERCHANT", merchant, approved]),
  advanceRound: (root) => solidityPackedKeccak256(["string", "bytes32"], ["ADVANCE_ROUND", root]),
  setFrozen: (frozen) => solidityPackedKeccak256(["string", "bool"], ["COLD_SET_FROZEN", frozen]),
};

/** A private list of two people who get different amounts, and what the first one claims with. */
export function privateList({ campaignId, round, secrets, amounts }) {
  const nullifiers = secrets.map((s) => computeNullifier(campaignId, s));
  const tree = buildMerkleTree(nullifiers.map((n, i) => computeAmountLeaf(campaignId, round, n, amounts[i])));
  return { root: tree.root, nullifier: nullifiers[0], proof: tree.getProof(0), amount: amounts[0] };
}

export const signPair = (keys, digest, sign) => ({
  pkA: keys[0].publicKeyHex,
  sigA: sign(digest, keys[0].secretKey).signatureHex,
  pkB: keys[1].publicKeyHex,
  sigB: sign(digest, keys[1].secretKey).signatureHex,
});
export const everydayPair = (keys, digest) => signPair(keys, digest, signMLDSA65);
export const coldPair = (keys, digest) => signPair(keys, digest, signSLHDSA128s);

export const campaignParams = ({ title, voucherAmount, expiresAt, accessCode, guardians, merchants, open, funding, merkleRoot = ZeroHash }) => ({
  title,
  asset: ZeroAddress,
  voucherAmount,
  expiresAt,
  openMerchants: open,
  merkleRoot,
  accessCodeHash: accessCode ? id(accessCode) : ZeroHash,
  mlDsaGuardians: guardians.ml.map((g) => g.fingerprint),
  slhDsaColdGuardians: guardians.slh.map((g) => g.fingerprint),
  initialMerchants: merchants,
  initialFunding: funding,
});

export { ZeroAddress, ZeroHash, id, keccak256 };
