import { Interface, getAddress, getBytes, isHexString, keccak256 } from "ethers";
import {
  SIGIL_SBT_ABI,
  SIGIL_VAULT_ABI,
  computeClaimDigest,
  computeGrantPassDigest,
  computeLinkWalletDigest,
  computePassRedeemDigest,
  computeRedeemDigest,
  computeRevokePassDigest,
  computeRotateKeyDigest,
  computeSbtMintDigest,
  computeSetRecoveryDigest,
} from "../src/lib/contracts.js";
import { verifyMLDSA65Local, verifySLHDSA128sLocal } from "../src/lib/pq.js";

const vaultAbi = new Interface(SIGIL_VAULT_ABI);
const sbtAbi = new Interface(SIGIL_SBT_ABI);

export const MAX_BATCH = 8;
const MAX_RECOVER = 20;
// Eight signed bills are about 47 KB, which is 95,000 hex characters.
export const MAX_DATA_CHARS = 200_000;

/** An error whose message is safe to show, with the HTTP status to send. */
export class RelayError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const refuse = (status, code, message) => {
  throw new RelayError(status, code, message);
};

const keyHash = (hex) => keccak256(hex).toLowerCase();

function requireMl(pk, sig, digest) {
  if (!verifyMLDSA65Local(getBytes(pk), getBytes(sig), digest)) {
    refuse(422, "BAD_SIGNATURE", "The signature doesn't match this request.");
  }
}

function checkBill(req, vaultAddress) {
  requireMl(
    req.mlDsaPubKey,
    req.mlDsaSig,
    computeRedeemDigest({
      vaultAddress,
      voucherId: req.voucherId,
      merchant: req.merchant,
      amount: req.amount,
      billId: req.billId,
      nonce: req.nonce,
      deadline: req.deadline,
    })
  );
  return keyHash(req.mlDsaPubKey);
}

async function checkClaim(a, { chain, vaultAddress }) {
  const round = await chain.campaignRound(a.campaignId);
  const mlDsaKeyHash = keyHash(a.mlDsaPubKey);
  requireMl(
    a.mlDsaPubKey,
    a.mlDsaSig,
    computeClaimDigest({ vaultAddress, campaignId: a.campaignId, round, nullifier: a.nullifier, mlDsaKeyHash, owner: a.owner })
  );
  return [mlDsaKeyHash];
}

function checkBills(a, { vaultAddress }) {
  if (a.reqs.length === 0 || a.reqs.length > MAX_BATCH) {
    refuse(400, "BAD_BATCH", `Send between 1 and ${MAX_BATCH} bills at a time.`);
  }
  return [...new Set(a.reqs.map((r) => checkBill(r, vaultAddress)))];
}

/** Refuses a call that X Layer would accept but that wouldn't do anything. */
async function mustDoSomething(name, { chain, to, data }, did) {
  let answer;
  try {
    answer = vaultAbi.decodeFunctionResult(name, await chain.call(to, data))[0];
  } catch (err) {
    const reason = revertName(err);
    if (reason) refuse(409, reason, `The contract would refuse this: ${reason}.`);
    throw err;
  }
  if (!answer.some(did)) refuse(409, "NOTHING_PAID", "That wouldn't change anything.");
}

/**
 * The only calls the relayer will ever pay for. Each entry checks the post-quantum signature
 * in this process and returns the fingerprints of the keys involved, for rate limiting.
 */
const ALLOWED = {
  vault: {
    claimVoucher: checkClaim,
    claimAmount: checkClaim,
    async redeemVoucher(a, { vaultAddress }) {
      return [checkBill(a.req, vaultAddress)];
    },
    async batchRedeemVouchers(a, context) {
      return checkBills(a, context);
    },
    async settleBills(a, context) {
      const keys = checkBills(a, context);
      await mustDoSomething("settleBills", context, (paid) => paid);
      return keys;
    },
    async grantSpendingPass(a, { chain, vaultAddress }) {
      const { voucherId, passKeyHash, merchantLimit, maxAmount, maxUses, expiresAt } = a;
      const nonce = await chain.voucherNonce(voucherId);
      requireMl(
        a.ownerMlDsaPubKey,
        a.ownerMlDsaSig,
        computeGrantPassDigest({ vaultAddress, voucherId, passKeyHash, merchantLimit, maxAmount, maxUses, expiresAt, nonce })
      );
      return [keyHash(a.ownerMlDsaPubKey)];
    },
    async revokeSpendingPass(a, { chain, vaultAddress }) {
      const nonce = await chain.voucherNonce(a.voucherId);
      requireMl(
        a.ownerMlDsaPubKey,
        a.ownerMlDsaSig,
        computeRevokePassDigest({ vaultAddress, voucherId: a.voucherId, passId: a.passId, nonce })
      );
      return [keyHash(a.ownerMlDsaPubKey)];
    },
    async redeemWithPass(a, { chain, vaultAddress }) {
      const { passId, merchant, amount, billId, deadline } = a;
      const uses = await chain.passUses(passId);
      requireMl(
        a.passMlDsaPubKey,
        a.passMlDsaSig,
        computePassRedeemDigest({ vaultAddress, passId, merchant, amount, billId, uses, deadline })
      );
      return [keyHash(a.passMlDsaPubKey)];
    },
    /** Carries no signature: the SigilPass contract already knows which key replaced which. */
    async recoverVouchers(a, context) {
      if (a.campaignIds.length === 0 || a.campaignIds.length > MAX_RECOVER) {
        refuse(400, "BAD_BATCH", `Send between 1 and ${MAX_RECOVER} campaigns at a time.`);
      }
      const now = (await context.chain.currentKey(a.oldKeyHash)).toLowerCase();
      if (now === a.oldKeyHash.toLowerCase()) refuse(409, "KeyNotReplaced", "That key hasn't been replaced.");
      await mustDoSomething("recoverVouchers", context, (moved) => moved > 0n);
      return [now];
    },
  },
  sbt: {
    async mintWithProof(a, { sbtAddress }) {
      const mlDsaKeyHash = keyHash(a.mlDsaPubKey);
      requireMl(a.mlDsaPubKey, a.mlDsaSig, computeSbtMintDigest({ sbtAddress, recipient: a.recipient, mlDsaKeyHash }));
      return [mlDsaKeyHash];
    },
    async linkWallet(a, { chain, sbtAddress }) {
      const mlDsaKeyHash = keyHash(a.mlDsaPubKey);
      const { tokenId, nonce } = await chain.passOfKey(mlDsaKeyHash);
      requireMl(
        a.mlDsaPubKey,
        a.mlDsaSig,
        computeLinkWalletDigest({ sbtAddress, tokenId, mlDsaKeyHash, newOwner: a.newOwner, nonce })
      );
      return [mlDsaKeyHash];
    },
    async setRecoveryKey(a, { chain, sbtAddress }) {
      const mlDsaKeyHash = keyHash(a.mlDsaPubKey);
      const { tokenId, nonce } = await chain.passOfKey(mlDsaKeyHash);
      requireMl(
        a.mlDsaPubKey,
        a.mlDsaSig,
        computeSetRecoveryDigest({ sbtAddress, tokenId, mlDsaKeyHash, recoveryHash: a.slhDsaRecoveryHash, nonce })
      );
      return [mlDsaKeyHash];
    },
    async rotateKeyWithSLHDSA(a, { chain, sbtAddress }) {
      const { mlDsaKeyHash, nonce } = await chain.passById(a.tokenId);
      const newKeyHash = keyHash(a.newMlDsaPubKey);
      const digest = computeRotateKeyDigest({
        sbtAddress,
        tokenId: a.tokenId,
        mlDsaKeyHash,
        newKeyHash,
        nextRecoveryHash: a.nextRecoveryHash,
        nonce,
      });
      requireMl(a.newMlDsaPubKey, a.newMlDsaSig, digest);
      if (!verifySLHDSA128sLocal(getBytes(a.slhDsaPubKey), digest, getBytes(a.slhDsaSig))) {
        refuse(422, "BAD_SIGNATURE", "The recovery signature doesn't match this request.");
      }
      return [newKeyHash, keyHash(a.slhDsaPubKey)];
    },
  },
};

export const ALLOWED_CALLS = Object.entries(ALLOWED).flatMap(([target, fns]) =>
  Object.keys(fns).map((name) => `${target}.${name}`)
);

/** Decodes calldata and refuses anything that isn't an allowed call to a SigilPay contract. */
export function decodeCall({ to, data }, { vaultAddress, sbtAddress }) {
  if (typeof to !== "string" || typeof data !== "string") refuse(400, "BAD_REQUEST", "Send `to` and `data`.");
  if (data.length > MAX_DATA_CHARS) refuse(413, "TOO_LARGE", "That request is too large.");
  if (!isHexString(data) || data.length < 10) refuse(400, "BAD_REQUEST", "`data` must be hex calldata.");

  let address;
  try {
    address = getAddress(to);
  } catch {
    refuse(400, "BAD_REQUEST", "`to` isn't an address.");
  }
  const target =
    address === getAddress(vaultAddress) ? "vault" : address === getAddress(sbtAddress) ? "sbt" : null;
  if (!target) refuse(403, "NOT_ALLOWED", "The relayer only calls SigilPay contracts.");

  const abi = target === "vault" ? vaultAbi : sbtAbi;
  const fragment = abi.getFunction(data.slice(0, 10));
  if (!fragment || !Object.hasOwn(ALLOWED[target], fragment.name)) {
    refuse(403, "NOT_ALLOWED", "The relayer doesn't pay for that call.");
  }
  let args;
  try {
    args = abi.decodeFunctionData(fragment, data);
    // Re-encoding must give the same bytes, so nothing extra can be smuggled in and paid for.
    if (abi.encodeFunctionData(fragment, args).toLowerCase() !== data.toLowerCase()) throw new Error("not canonical");
  } catch {
    refuse(400, "BAD_REQUEST", "The calldata couldn't be read.");
  }
  return { target, name: fragment.name, args, to: address };
}

/** Name of the custom error in a revert, if it is one of ours. */
export function revertName(err) {
  const data = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
  const hex = typeof data === "string" ? data : data?.data;
  if (!isHexString(hex) || hex.length < 10) return "";
  for (const abi of [vaultAbi, sbtAbi]) {
    try {
      const parsed = abi.parseError(hex);
      if (parsed) return parsed.name;
    } catch {
      // Not in this ABI.
    }
  }
  return "";
}

/**
 * The part of an address that one person controls. Home connections get a whole IPv6 /64, which is
 * more addresses than any limit could count, so those share one allowance.
 */
export function network(ip) {
  const text = String(ip).toLowerCase().split("%")[0];
  const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  if (!text.includes(":")) return text;
  const [head, tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/**
 * Handles one relay request. Order matters: cheap checks first, then rate limits, then the
 * signature, then a dry run. Only a call that would succeed is ever signed and paid for.
 */
export async function relay({ body, ip }, { config, chain, limiter }) {
  const call = decodeCall(body ?? {}, config);
  await limiter.check(`ip:${network(ip)}`, config.limits.perIp);

  const keys = await ALLOWED[call.target][call.name](call.args, { ...config, chain, to: call.to, data: body.data });
  for (const key of keys) await limiter.check(`key:${key}`, config.limits.perKey);

  const fingerprint = keccak256(body.data);
  const earlier = await limiter.recall(fingerprint);
  if (earlier) return { hash: earlier, repeated: true };

  let gas;
  try {
    gas = await chain.estimateGas(call.to, body.data);
  } catch (err) {
    const name = revertName(err);
    if (name) refuse(409, name, `The contract would refuse this: ${name}.`);
    throw err;
  }
  const gasLimit = (gas * 120n) / 100n;
  if (gasLimit > config.limits.maxGas) refuse(422, "TOO_EXPENSIVE", "That call uses more gas than the relayer covers.");

  const { gasPrice, balance } = await chain.funds();
  if (gasPrice > config.limits.maxGasPrice) refuse(503, "GAS_PRICE_HIGH", "Gas is unusually expensive. Try again later.");
  // `send` bids a tenth more than the going price.
  if (balance < (gasLimit * gasPrice * 110n) / 100n + config.limits.minBalance) {
    refuse(503, "OUT_OF_FUNDS", "The relayer is out of gas money. Connect a wallet to send this yourself.");
  }

  // Counted last, so refused requests don't use up everyone's daily allowance.
  await limiter.check("all", config.limits.global);
  const hash = await chain.send(call.to, body.data, gasLimit, gasPrice);
  // It's sent and paid for, so a store that's down must not turn this into an error.
  await limiter.remember(fingerprint, hash).catch(() => {});
  return { hash };
}
