import { DEPLOYED } from "./xlayer.js";
import { billPaid } from "./live.js";
import { savedList, storage } from "./storage.js";

/** Payments this browser signed, newest first. The chain has the real record. This one has shop names. */
const KEY = `sigilpay.payments.${DEPLOYED.vaultAddress.toLowerCase()}`;
const KEEP = 100;

export const savedPayments = () => savedList(KEY);

export function savePayment(entry) {
  const rest = savedPayments().filter((p) => p.billId !== entry.billId);
  return storage.set(KEY, JSON.stringify([entry, ...rest].sort((a, b) => b.at - a.at).slice(0, KEEP)));
}

export const waitingOn = (payments, voucherId) =>
  payments.filter((p) => p.state === "signed" && p.voucherId === voucherId && p.deadline > Date.now() / 1000);

/** Money promised to shops that haven't settled yet. It's still in the balance but shouldn't be spent twice. */
export const promised = (payments, voucherId) =>
  waitingOn(payments, voucherId).reduce((sum, p) => sum + BigInt(p.amount), 0n);

/** Asks X Layer about bills that were signed but not seen settling, and saves what it says. */
export async function refreshPayments() {
  for (const p of savedPayments().filter((entry) => entry.state === "signed")) {
    if (await billPaid(p.voucherId, p.billId)) savePayment({ ...p, state: "paid" });
    // A day of slack, in case this device's clock is wrong.
    else if (p.deadline + 86400 < Date.now() / 1000) savePayment({ ...p, state: "expired" });
  }
  return savedPayments();
}
