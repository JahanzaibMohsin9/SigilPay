import { keccak256, parseUnits, solidityPackedKeccak256, toUtf8Bytes } from "ethers";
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

/** A leaf for a list that gives each person their own amount. */
export function computeAmountLeaf(campaignId, round, nullifier, amount) {
  return solidityPackedKeccak256(
    ["uint256", "uint32", "bytes32", "uint256"],
    [BigInt(campaignId), Number(round), nullifier, amount]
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

/** Lower case letters and digits of any alphabet, with accents dropped: "José" becomes "jose". */
const normalizeName = (s) =>
  String(s || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** One bit for each letter a name uses, sharing 32 bits between all letters. */
const lettersIn = (name) => {
  let bits = 0;
  for (let i = 0; i < name.length; i++) bits |= 1 << (name.charCodeAt(i) & 31);
  return bits;
};

/** One edit adds at most one letter and removes one, so two edits change four bits at most. */
function farApart(a, b) {
  let diff = a ^ b;
  for (let n = 0; n < 4 && diff; n++) diff &= diff - 1;
  return diff !== 0;
}

/** True if at most two letters differ. Gives up early, because a list compares every pair of names. */
function almostSame(a, b) {
  if (Math.abs(a.length - b.length) > 2) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (row[j] < best) best = row[j];
    }
    if (best > 2) return false;
    prev = row;
  }
  return prev[b.length] <= 2;
}

/** Splits one line at commas, tabs or semicolons, leaving "quoted, parts" whole. */
function splitRow(line) {
  const parts = [""];
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char !== '"') parts[parts.length - 1] += char;
      else if (line[i + 1] === '"') parts[parts.length - 1] += line[i++];
      else quoted = false;
    } else if (char === '"' && !parts.at(-1).trim()) {
      parts[parts.length - 1] = "";
      quoted = true;
    } else if (/[,\t;]/.test(char)) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts.map((s) => s.trim());
}

/** A typed amount in the token's smallest unit, or 0n if it isn't one. */
function readAmount(text, decimals) {
  try {
    const units = parseUnits(String(text ?? "").replace(/,/g, "").trim(), decimals);
    return units > 0n ? units : 0n;
  } catch {
    return 0n;
  }
}

/**
 * How rows are read. Claim codes depend on it, so a campaign keeps the format it was made with:
 * changing format 1 or 2 would change the codes of campaigns that are already out there.
 */
export const ROSTER_FORMAT = 2;
const FORMATS = {
  1: {
    split: (line) => line.split(/[,\t;]/).map((s) => s.trim()),
    isHeader: ([a, b = ""]) => /name|handle|recipient/i.test(a) && /id|code|wallet|contact/i.test(b),
  },
  2: {
    split: splitRow,
    // Whole words only, or someone called Handley with the ID "ID-1" would be taken for a heading.
    isHeader: ([a, b = ""]) =>
      /^((full|first|last|display|user) ?)?(name|handle|recipient)s?$/i.test(a) &&
      /^((user|member|employee|recipient|reference) ?)?(id|ids|code|wallet|contact|reference)$/i.test(b),
  },
};

/**
 * Parses a CSV/TSV recipient list strictly in-browser (zero PII leaves the device),
 * flagging exact duplicate IDs, shared contacts, and fuzzy-matching names.
 *
 * A recipient's claim code is worked out from `salt`. Real campaigns must pass a random one and
 * keep it private: without it, anyone who can guess an ID could work out that person's code.
 *
 * With `decimals`, a fourth column holds what each person gets, and the amounts become part of the list.
 */
export function parseAndAuditRoster(csvText, campaignId = 1, round = 1, salt = "", format = ROSTER_FORMAT, decimals = null) {
  const varied = decimals !== null;
  const { split, isHeader } = FORMATS[format];
  const lines = String(csvText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const rows = [];
  const norms = [];
  const letters = [];
  const seenIds = new Map();
  const seenContacts = new Map();
  const warnings = [];

  for (let i = 0; i < lines.length; i++) {
    const parts = split(lines[i]);
    if (i === 0 && isHeader(parts)) continue;
    const name = parts[0] || `Recipient ${rows.length + 1}`;
    const refId = parts[1] || `ID-${1001 + rows.length}`;
    const contact = parts[2] || "";
    const rowWarnings = [];
    const amount = varied ? readAmount(parts[3], decimals) : 0n;
    if (varied && !amount) rowWarnings.push(t("No amount in the fourth column"));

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
    const mine = lettersIn(norm);
    for (let j = 0; norm && j < rows.length; j++) {
      if (farApart(mine, letters[j])) continue;
      const other = norms[j];
      if (norm === other || (norm.length >= 5 && other.length >= 5 && almostSame(norm, other))) {
        rowWarnings.push(t("Similar name to {name} in row {row}", { name: rows[j].name, row: j + 1 }));
        break;
      }
    }

    norms.push(norm);
    letters.push(mine);
    const secret = keccak256(toUtf8Bytes(`SIGIL_SECRET::${salt}::${refId}::${rows.length}`)).slice(2, 26);
    const nullifier = computeNullifier(campaignId, secret);
    const leaf = varied ? computeAmountLeaf(campaignId, round, nullifier, amount) : computeLeaf(campaignId, round, nullifier);

    if (rowWarnings.length > 0) {
      warnings.push({ rowIndex: rows.length, name, refId, messages: rowWarnings });
    }

    rows.push({
      index: rows.length,
      name,
      refId,
      contact,
      amount,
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
    totalAmount: rows.reduce((sum, r) => sum + r.amount, 0n),
    amountsOk: !varied || rows.every((r) => r.amount > 0n),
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
