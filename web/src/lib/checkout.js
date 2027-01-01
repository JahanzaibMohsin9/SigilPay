/**
 * How a till and a customer's phone talk to each other. The till shows a link as a QR code. The
 * phone signs, then either pays over the network or, with no connection, plays the signed bill back
 * as a short loop of QR codes: a post-quantum signature is too big for one.
 */
import { ZeroAddress, concat, decodeBase64, encodeBase64, hexlify, toBeHex } from "ethers";
import { DEPLOYED, readAddress } from "./xlayer.js";

const PK = 1952;
const SIG = 3309;
const FRAME_CHARS = 300;

/** Marks which vault a bill is for, so a code from another deployment is refused. */
const vaultTag = (vault) => vault.slice(2, 10).toLowerCase();

const toUrlText = (bytes) => encodeBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromUrlText = (text) => decodeBase64(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4));

/**
 * The bill is packed into 85 bytes, so the QR code stays coarse enough for any phone's camera:
 * 4 for the vault, 8 for the campaign, 20 for the shop, 16 for the amount, 32 for the bill number
 * and 5 for the deadline.
 */
const BILL_BYTES = 85;

export function payLink(origin, { campaignId, merchantAddr, amount, billId, deadline, merchantName }, vault = DEPLOYED.vaultAddress) {
  const packed = concat([
    `0x${vaultTag(vault)}`,
    toBeHex(BigInt(campaignId), 8),
    merchantAddr,
    toBeHex(BigInt(amount), 16),
    billId,
    toBeHex(deadline, 5),
  ]);
  const shop = merchantName ? `&shop=${encodeURIComponent(merchantName.slice(0, 40))}` : "";
  return `${origin}/?tab=pay#pay=${toUrlText(packed)}${shop}`;
}

/** Reads a bill out of a link or a page's hash. Returns null for anything else. */
export function readPayLink(text, vault = DEPLOYED.vaultAddress) {
  const p = new URLSearchParams(String(text || "").split("#")[1]);
  let bytes;
  try {
    bytes = fromUrlText(p.get("pay") || "");
  } catch {
    return null;
  }
  if (bytes.length !== BILL_BYTES) return null;
  const at = (from, to) => hexlify(bytes.slice(from, to));
  const merchantAddr = readAddress(at(12, 32));
  const amount = BigInt(at(32, 48));
  if (!merchantAddr || merchantAddr === ZeroAddress || amount === 0n) return null;
  return {
    campaignId: String(BigInt(at(4, 12))),
    merchantAddr,
    amount: String(amount),
    billId: at(48, 80),
    deadline: Number(at(80, 85)),
    // Whoever made the link chose this name, so the address is always shown beside it.
    merchantName: (p.get("shop") || "").replace(/[\p{C}]/gu, "").slice(0, 40),
    wrongVault: at(0, 4) !== `0x${vaultTag(vault)}`,
  };
}

/** The signed half of a bill. The till already has the rest. */
export function packSigned({ billId, nonce, publicKeyHex, signatureHex }) {
  return encodeBase64(concat([billId, toBeHex(BigInt(nonce), 8), publicKeyHex, signatureHex]));
}

export function unpackSigned(text) {
  const bytes = decodeBase64(text);
  if (bytes.length !== 40 + PK + SIG) throw new Error("wrong length");
  const nonce = BigInt(hexlify(bytes.slice(32, 40)));
  return {
    billId: hexlify(bytes.slice(0, 32)),
    nonce: nonce > BigInt(Number.MAX_SAFE_INTEGER) ? String(nonce) : Number(nonce),
    publicKeyHex: hexlify(bytes.slice(40, 40 + PK)),
    signatureHex: hexlify(bytes.slice(40 + PK)),
  };
}

/** Cuts a signed bill into texts that each fit an easily scanned QR code. */
export function toFrames(signed) {
  const text = packSigned(signed);
  const total = Math.ceil(text.length / FRAME_CHARS);
  const id = signed.billId.slice(2, 10);
  return Array.from({ length: total }, (_, i) => `SP1/${id}/${i}/${total}/${text.slice(i * FRAME_CHARS, (i + 1) * FRAME_CHARS)}`);
}

/** Collects frames in any order until a signed bill is complete. */
export function frameCollector() {
  let id = "";
  let parts = new Map();
  let total = 0;
  return (text) => {
    const match = /^SP1\/([0-9a-f]{8})\/(\d{1,2})\/(\d{1,2})\/([A-Za-z0-9+/=]+)$/.exec(text);
    if (!match) return { got: parts.size, total, signed: null };
    const [, from, index, count, piece] = match;
    if (from !== id || Number(count) !== total) {
      id = from;
      total = Number(count);
      parts = new Map();
    }
    if (Number(index) < total) parts.set(Number(index), piece);
    if (parts.size < total) return { got: parts.size, total, signed: null };
    try {
      const signed = unpackSigned(Array.from({ length: total }, (_, i) => parts.get(i)).join(""));
      return { got: total, total, signed };
    } catch {
      parts = new Map();
      return { got: 0, total, signed: null };
    }
  };
}

/**
 * What a payment the vault recorded means for a bill: "paid", "short", or "" if it isn't for it.
 * Anyone can start a campaign with a token they made up and put any bill number on a payment from
 * it, so only the campaign on the bill counts, and only at its full amount.
 */
export function paymentFor(bill, payment) {
  const same =
    payment.billId === bill.billId && payment.merchant === bill.merchantAddr && String(payment.campaignId) === String(bill.campaignId);
  if (!same) return "";
  return payment.gross >= BigInt(bill.amount) ? "paid" : "short";
}
