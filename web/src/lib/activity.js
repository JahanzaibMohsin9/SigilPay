import { Contract, Interface, ZeroHash, zeroPadValue, toBeHex } from "ethers";
import { SIGIL_SBT_ABI, SIGIL_VAULT_ABI } from "./contracts.js";
import { TIERS, read, rpc } from "./live.js";
import { DEPLOYED } from "./xlayer.js";

export const WALL_SIZE = 24;
/** X Layer's RPC answers event queries for 100 blocks at a time. */
const LOG_SPAN = 100;
const FIRST_LOOK = 3;

const sbt = new Interface(SIGIL_SBT_ABI);
const vault = new Interface(SIGIL_VAULT_ABI);
const PASS_MINTED = sbt.getEvent("PassMinted").topicHash;
const REDEEMED = vault.getEvent("VoucherRedeemed").topicHash;

// Multicall3 lives at the same address on nearly every chain, X Layer included.
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const MULTICALL_ABI = [
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])",
];

/** Reads many values in one request. Answers come back in order, with null for any that failed. */
async function readSbt(calls) {
  const decode = (fn, data) => sbt.decodeFunctionResult(fn, data);
  try {
    const answers = await new Contract(MULTICALL, MULTICALL_ABI, rpc()).aggregate3(
      calls.map(([fn, args]) => ({
        target: DEPLOYED.sbtAddress,
        allowFailure: true,
        callData: sbt.encodeFunctionData(fn, args),
      }))
    );
    return answers.map(({ success, returnData }, i) => (success ? decode(calls[i][0], returnData) : null));
  } catch {
    // One at a time is slower, but it works without Multicall3.
    const out = [];
    for (const [fn, args] of calls) {
      out.push(
        await rpc()
          .call({ to: DEPLOYED.sbtAddress, data: sbt.encodeFunctionData(fn, args) })
          .then((data) => decode(fn, data))
          .catch(() => null)
      );
    }
    return out;
  }
}

/** The newest passes, newest first, as the contract describes them right now. */
export async function loadWall() {
  const total = Number(await read.sbt.totalSupply());
  const ids = Array.from({ length: Math.min(total, WALL_SIZE) }, (_, i) => total - i);
  const answers = await readSbt(ids.flatMap((id) => [["passData", [id]], ["ownerOf", [id]]]));
  const passes = ids
    .map((id, i) => {
      const data = answers[i * 2];
      if (!data || data.mlDsaKeyHash === ZeroHash) return null;
      return {
        id,
        keyHash: data.mlDsaKeyHash,
        mintedAt: Number(data.mintedAt),
        txCount: Number(data.verifiedTxCount),
        tier: TIERS[Number(data.tier)],
        owner: answers[i * 2 + 1]?.[0] ?? "",
      };
    })
    .filter(Boolean);
  if (ids.length && !passes.length) throw new Error("No pass could be read.");
  return { total, passes };
}

// ---- Mint transactions ----

const MINTS_KEY = `sigilpay.mints.${DEPLOYED.sbtAddress.toLowerCase()}`;
let mints;

/** Mint transactions found so far, by pass number. They never change, so they're kept. */
export function knownMints() {
  if (!mints) {
    try {
      mints = JSON.parse(localStorage.getItem(MINTS_KEY) || "{}") || {};
    } catch {
      mints = {};
    }
  }
  return mints;
}

/**
 * Finds the transaction that minted a pass. X Layer makes one block a second, so the mint's
 * time says which block it's in, and one small event query confirms it.
 */
export async function findMint({ id, mintedAt }, head) {
  const block = head.number - (head.timestamp - mintedAt);
  const [log] = await rpc().getLogs({
    address: DEPLOYED.sbtAddress,
    topics: [PASS_MINTED, zeroPadValue(toBeHex(id), 32)],
    fromBlock: Math.max(0, block - LOG_SPAN / 2 + 1),
    toBlock: Math.min(head.number, block + LOG_SPAN / 2),
  });
  if (!log) return "";
  mints = { ...knownMints(), [id]: log.transactionHash };
  try {
    localStorage.setItem(MINTS_KEY, JSON.stringify(mints));
  } catch {
    // Private browsing can refuse storage. The link still works for this visit.
  }
  return log.transactionHash;
}

// ---- Payments ----

/** Follows shop payments from a few minutes ago onward. Call it again to pick up new ones. */
export function paymentWatcher() {
  let next = 0;
  let seen = [];
  return async () => {
    const head = await rpc().getBlock("latest");
    let from = next || Math.max(0, head.number - LOG_SPAN * FIRST_LOOK + 1);
    // After a long sleep, carry on from recent blocks rather than reading everything missed.
    from = Math.max(from, head.number - LOG_SPAN * FIRST_LOOK + 1);
    while (from <= head.number) {
      const to = Math.min(from + LOG_SPAN - 1, head.number);
      const logs = await rpc().getLogs({ address: DEPLOYED.vaultAddress, topics: [REDEEMED], fromBlock: from, toBlock: to });
      const fresh = logs.map((log) => {
        const { args } = vault.parseLog(log);
        return {
          key: `${log.transactionHash}-${log.index}`,
          hash: log.transactionHash,
          at: head.timestamp - (head.number - log.blockNumber),
          campaignId: args.campaignId,
          gross: args.grossAmount,
        };
      });
      seen = [...fresh.reverse(), ...seen].slice(0, WALL_SIZE);
      from = to + 1;
      next = from;
    }
    return { head: { number: head.number, timestamp: head.timestamp }, payments: seen };
  };
}
