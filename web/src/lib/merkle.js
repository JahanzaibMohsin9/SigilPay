import { keccak256, solidityPackedKeccak256, toUtf8Bytes } from "ethers";
import { t } from "./i18n.js";

export function hashPair(a, b) {
  return a.toLowerCase() <= b.toLowerCase()
    ? solidityPackedKeccak256(["bytes32", "bytes32"], [a, b])
    : solidityPackedKeccak256(["bytes32", "bytes32"], [b, a]);
}

export function computeNullifier(campaignId, secret) {
  return solidityPackedKeccak256(
    ["string", "uint256", "string"],
    ["SIGIL_NULLIFIER_V1", BigInt(campaignId), String(secret)]
  );
}

export function computeLeaf(campaignId, round, nullifier) {
  return solidityPackedKeccak256(
    ["uint256", "uint32", "bytes32"],
    [BigInt(campaignId), Number(round), nullifier]
  );
}

/**
 * Builds a sorted-pair Keccak256 Merkle tree matching MerkleProofLib.sol byte-for-byte.
 */
export function buildMerkleTree(leaves) {
  if (!leaves || leaves.length === 0) {
    return { root: "0x" + "00".repeat(32), layers: [], getProof: () => [] };
  }
  const layers = [leaves.slice()];
  while (layers[layers.length - 1].length > 1) {
    const prev = layers[layers.length - 1];
    const next = [];
    for (let i = 0; i < prev.length; i += 2) {
      if (i + 1 < prev.length) {
        next.push(hashPair(prev[i], prev[i + 1]));
      } else {
        next.push(prev[i]);
      }
    }
    layers.push(next);
  }

  const root = layers[layers.length - 1][0];
  function getProof(index) {
    const proof = [];
    let idx = index;
    for (let level = 0; level < layers.length - 1; level++) {
      const layer = layers[level];
      const siblingIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
      if (siblingIdx < layer.length) {
        proof.push(layer[siblingIdx]);
      }
      idx = Math.floor(idx / 2);
    }
    return proof;
  }

  return { root, layers, getProof };
}

export function verifyMerkleProof(proof, root, leaf) {
  let computed = leaf;
  for (const sibling of proof) {
    computed = hashPair(computed, sibling);
  }
  return computed.toLowerCase() === root.toLowerCase();
}

function normalizeName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

/**
 * Parses a CSV/TSV recipient list strictly in-browser (zero PII leaves the device),
 * flagging exact duplicate IDs, shared contacts, and fuzzy-matching names.
 *
 * A recipient's claim code is worked out from `salt`. Real campaigns must pass a random one and
 * keep it private: without it, anyone who can guess an ID could work out that person's code.
 */
export function parseAndAuditRoster(csvText, campaignId = 1, round = 1, salt = "") {
  const lines = String(csvText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const rows = [];
  const seenIds = new Map();
  const seenContacts = new Map();
  const warnings = [];

  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(/[,\t;]/).map((s) => s.trim());
    if (i === 0 && /name|handle|recipient/i.test(parts[0]) && /id|code|wallet|contact/i.test(parts[1] || "")) {
      continue;
    }
    const name = parts[0] || `Recipient ${rows.length + 1}`;
    const refId = parts[1] || `ID-${1001 + rows.length}`;
    const contact = parts[2] || "";
    const rowWarnings = [];

    const idKey = refId.toLowerCase();
    if (seenIds.has(idKey)) {
      rowWarnings.push(t("Duplicate ID matches row {row}", { row: seenIds.get(idKey) + 1 }));
    } else {
      seenIds.set(idKey, rows.length);
    }

    const contactKey = contact.replace(/\s+/g, "").toLowerCase();
    if (contactKey) {
      if (seenContacts.has(contactKey)) {
        rowWarnings.push(t("Shared contact with row {row}", { row: seenContacts.get(contactKey) + 1 }));
      } else {
        seenContacts.set(contactKey, rows.length);
      }
    }

    const norm = normalizeName(name);
    for (let j = 0; j < rows.length; j++) {
      const otherNorm = normalizeName(rows[j].name);
      if (norm.length >= 5 && otherNorm.length >= 5 && levenshtein(norm, otherNorm) <= 2) {
        rowWarnings.push(t("Similar name to {name} in row {row}", { name: rows[j].name, row: j + 1 }));
        break;
      }
    }

    const secret = keccak256(toUtf8Bytes(`SIGIL_SECRET::${salt}::${refId}::${rows.length}`)).slice(2, 26);
    const nullifier = computeNullifier(campaignId, secret);
    const leaf = computeLeaf(campaignId, round, nullifier);

    if (rowWarnings.length > 0) {
      warnings.push({ rowIndex: rows.length, name, refId, messages: rowWarnings });
    }

    rows.push({
      index: rows.length,
      name,
      refId,
      contact,
      secret,
      nullifier,
      leaf,
      warnings: rowWarnings,
    });
  }

  const tree = buildMerkleTree(rows.map((r) => r.leaf));
  const recipients = rows.map((r, idx) => ({
    ...r,
    proof: tree.getProof(idx),
  }));

  return {
    recipients,
    merkleRoot: tree.root,
    warnings,
    totalCount: recipients.length,
  };
}

/**
 * Exact commercial fee split (0.50% = 50 bps) & dust-free pro-rata refund calculator
 * matching SigilVault.sol integer arithmetic.
 */
export function computeCommercialFeeSplit(grossAmountWei, feeBps = 50n) {
  const gross = BigInt(grossAmountWei);
  const fee = (gross * BigInt(feeBps)) / 10000n;
  const merchantNet = gross - fee;
  return { gross, fee, merchantNet };
}

export function computeProRataRefunds(unclaimedWei, sponsorAmounts) {
  const pool = BigInt(unclaimedWei);
  const totalFunded = sponsorAmounts.reduce((acc, s) => acc + BigInt(s.amount), 0n);
  if (totalFunded === 0n || pool === 0n) {
    return sponsorAmounts.map((s) => ({ ...s, refund: 0n }));
  }
  let distributed = 0n;
  return sponsorAmounts.map((s, i) => {
    const share =
      i === sponsorAmounts.length - 1
        ? pool - distributed
        : (pool * BigInt(s.amount)) / totalFunded;
    if (i < sponsorAmounts.length - 1) distributed += share;
    return { ...s, refund: share };
  });
}
