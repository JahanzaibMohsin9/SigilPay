import React, { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { Delete, PenLine, QrCode } from "lucide-react";
import { ZeroAddress, keccak256, getBytes, parseUnits, formatUnits } from "ethers";
import { signMLDSA65, verifyMLDSA65Local } from "../lib/pq.js";
import { computeRedeemDigest, computeVoucherId } from "../lib/contracts.js";
import { computeCommercialFeeSplit } from "../lib/merkle.js";
import { verifyMLDSA65OnChain, readAddress, DEPLOYED } from "../lib/xlayer.js";
import { LIVE, amountText, billNumber, loadCampaign, loadVoucher, read, rpc, send } from "../lib/live.js";
import { pack, savedList, storage, unpack } from "../lib/storage.js";
import { useLive } from "../lib/useLive.js";
import { t } from "../lib/i18n.js";
import { Button, Field, Notice, PageHead, SectionHead, Sigil, Tag, TxLink, friendlyError, nextPaint, useToast } from "./ui.jsx";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];
const DEMO_VAULT = "0x0000000000000000000000000000000000005161";
/** The relayer takes this many bills in one transaction. */
const BATCH = 8;

const DAY = 86400;
/** Paid bills to keep in the list after a reload. */
const KEEP_PAID = 50;
const BILLS_KEY = `sigilpay.bills.${DEPLOYED.vaultAddress.toLowerCase()}`;
const LAST_POOL_KEY = `sigilpay.till.${DEPLOYED.vaultAddress.toLowerCase()}`;

const savedBills = () => (LIVE ? savedList(BILLS_KEY) : []);

/** Signed bills are worth money, so they outlive a reload. Returns false if the browser refused. */
function saveBills(queue) {
  if (!LIVE) return true;
  const paid = queue.filter((q) => q.settled).slice(0, KEEP_PAID);
  return storage.set(BILLS_KEY, JSON.stringify(queue.filter((q) => !q.settled || paid.includes(q))));
}

const checkBill = (item, digest = item.digest) =>
  verifyMLDSA65Local(getBytes(item.publicKeyHex), getBytes(item.signatureHex), digest);

export default function MerchantTill({ identity, wallet }) {
  const [merchantName, setMerchantName] = useState("X Layer Espresso & Mart");
  const [merchantAddr, setMerchantAddr] = useState("0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625");
  const [campaignId, setCampaignId] = useState(String(DEPLOYED.demoCampaignId || 1));
  const [amount, setAmount] = useState(LIVE ? "" : "12.50");
  const [offline, setOffline] = useState(!LIVE);
  const [bill, setBill] = useState(null);
  const [billQr, setBillQr] = useState("");
  const [queue, setQueue] = useState(savedBills);
  const [result, setResult] = useState(null);
  const [settling, setSettling] = useState(false);
  const toast = useToast();
  const counterRef = useRef(null);

  const id = campaignId.trim();
  const shop = readAddress(merchantAddr);
  const addrOk = Boolean(shop) && shop !== ZeroAddress;
  const poolKey = `${id}/${identity.fingerprint}/${shop}`;
  const pool = useLive(async () => {
    if (!/^\d{1,18}$/.test(id)) return null;
    const [campaign, voucher] = await Promise.all([loadCampaign(id), loadVoucher(id, identity.fingerprint)]);
    const approved = campaign.openMerchants || (addrOk && (await read.vault.approvedMerchant(id, shop)));
    const found = { campaign, voucher, approved };
    storage.set(LAST_POOL_KEY, pack({ for: poolKey, ...found }));
    return found;
  }, [poolKey]);
  // With no connection, the till works from the last answer it got to this same question.
  const lastPool = useMemo(() => unpack(storage.get(LAST_POOL_KEY)), [pool.error]);
  const known = pool.data || (pool.error && lastPool?.for === poolKey ? lastPool : null);

  const unit = LIVE
    ? { decimals: known?.campaign.decimals ?? 18, symbol: known?.campaign.symbol ?? "OKB", places: 6 }
    : { decimals: 6, symbol: "USDT", places: 2 };
  const money = (units) => {
    if (LIVE) return `${amountText(units, unit.decimals, 8)} ${unit.symbol}`;
    const [whole, cents = ""] = formatUnits(units, 6).split(".");
    return `$${Number(whole).toLocaleString("en-US")}.${cents.padEnd(2, "0")}`;
  };
  const amountPattern = new RegExp(`^\\d{0,6}(\\.\\d{0,${unit.places}})?$`);

  const gross =
    amountPattern.test(amount) && /\d/.test(amount) ? parseUnits(amount.replace(/\.$/, "") || "0", unit.decimals) : 0n;
  const split = computeCommercialFeeSplit(gross, 50n);
  const voucher = known?.voucher;
  const now = Date.now() / 1000;
  const sameVoucher = (a, b) => a.voucherId === b.voucherId;
  const expired = queue.filter((q) => LIVE && !q.settled && q.deadline <= now);
  // A bill that can't be paid any more: it expired, the voucher moved on without it, for example on
  // another device, or it was signed to follow a bill that has since expired.
  const isStale = (q) =>
    LIVE &&
    !q.settled &&
    (expired.includes(q) ||
      (voucher && sameVoucher(q, voucher) && q.nonce < Number(voucher.nonce)) ||
      expired.some((e) => sameVoucher(e, q) && e.nonce < q.nonce && q.deadline - DAY < e.deadline));
  const open = queue.filter((q) => !q.settled && !isStale(q));
  const mine = voucher ? open.filter((q) => sameVoucher(q, voucher)) : open;
  const queued = mine.reduce((sum, q) => sum + BigInt(q.signedAmount || q.amount), 0n);
  const left = voucher ? voucher.balance - queued : 0n;

  let blocked = "";
  if (LIVE) {
    if (!known) blocked = pool.error ? friendlyError(pool.error) : t("Reading the voucher from X Layer.");
    else if (!voucher.active) blocked = t("This browser's key has no voucher here. Claim one first.");
    else if (!known.approved) blocked = t("This campaign hasn't approved that shop.");
    else if (known.campaign.frozen) blocked = t("The cold guardians have frozen this campaign.");
    else if (gross > left) blocked = t("That's more than the {amount} left on the voucher.", { amount: money(left > 0n ? left : 0n) });
  }

  // Payments spend a voucher in order, so a bill can only settle after the ones signed before it.
  const good = open.filter((q) => q.localVerified).sort((a, b) => a.nonce - b.nonce);
  const ready = LIVE
    ? good.filter((q) => !open.some((other) => !other.localVerified && sameVoucher(other, q) && other.nonce < q.nonce))
    : good;

  useEffect(() => {
    setBillQr("");
    if (!bill) return;
    // On a phone the customer's screen sits below the keypad, so bring it into view.
    if (window.matchMedia("(max-width: 860px)").matches) {
      counterRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    QRCode.toDataURL(JSON.stringify(bill), { width: 400, margin: 0 }).then(setBillQr).catch(() => {});
  }, [bill]);

  useEffect(() => {
    saveBills(queue);
  }, [queue]);

  // A till open in another tab shares the same bills.
  useEffect(() => {
    const onStorage = (e) => e.key === BILLS_KEY && setQueue(savedBills());
    window.addEventListener("storage", onStorage);
    window.addEventListener("online", pool.reload);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("online", pool.reload);
    };
  }, [pool.reload]);

  // A payment can land after the till stopped waiting for it. Its receipt says so.
  const unsure = queue.filter((q) => q.sent && !q.settled && isStale(q));
  useEffect(() => {
    for (const hash of new Set(unsure.map((q) => q.sent))) {
      rpc()
        .getTransactionReceipt(hash)
        .then((receipt) => receipt?.status === 1 && markSettled(unsure.filter((q) => q.sent === hash), hash))
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unsure.map((q) => q.billId).join()]);

  // Bills are tied to one key's voucher, so a new key starts with an empty till.
  useEffect(() => {
    setBill(null);
  }, [identity.fingerprint, id]);

  function editAmount(next) {
    if (amountPattern.test(next)) setAmount(next);
  }

  function pressKey(key) {
    if (key === "back") setAmount((a) => a.slice(0, -1));
    else editAmount(amount === "0" && key !== "." ? key : `${amount}${key}`);
  }

  function handleCreateBill() {
    if (gross <= 0n || !addrOk || blocked) return;
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const voucherId = computeVoucherId(LIVE ? id : 1, identity.fingerprint);
    const waiting = open.filter((q) => q.voucherId === voucherId).length;
    setBill({
      code,
      billId: billNumber(code),
      merchantName,
      merchantAddr: shop,
      amount: gross.toString(),
      voucherId,
      nonce: Number(voucher?.nonce ?? queue.length) + (LIVE ? waiting : 0),
      deadline: Math.floor(Date.now() / 1000) + DAY,
    });
    setResult(null);
  }

  const digestOf = (item, value = item.amount) =>
    computeRedeemDigest({
      vaultAddress: DEPLOYED.vaultAddress || DEMO_VAULT,
      voucherId: item.voucherId,
      merchant: item.merchantAddr,
      amount: BigInt(value),
      billId: item.billId,
      nonce: BigInt(item.nonce),
      deadline: BigInt(item.deadline),
    });

  async function handleCustomerSign() {
    const digest = digestOf(bill);
    const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);
    const item = {
      ...bill,
      digest,
      publicKeyHex: identity.publicKeyHex,
      signatureHex,
      sigilHash: keccak256(signature),
      localVerified: verifyMLDSA65Local(identity.publicKey, signature, digest),
      settled: false,
    };
    setQueue((prev) => [item, ...prev]);
    setBill(null);
    if (!saveBills([item, ...queue])) toast(t("This browser can't store bills. Settle them before you close the page."), "bad");
    else if (offline) toast(t("Bill {code} signed and added to your bills.", { code: item.code }));
    // Anything signed earlier has to go first.
    if (!offline) await settle(LIVE ? [...ready, item] : [item]);
  }

  /** Changes the amount on a signed bill, or puts it back, so the local check can be seen working. */
  function handleTamper(billId) {
    setQueue((prev) =>
      prev.map((item) => {
        if (item.billId !== billId) return item;
        const altered = item.signedAmount ?? String(BigInt(item.amount) / 2n + 1n);
        const digest = digestOf(item, altered);
        return {
          ...item,
          signedAmount: item.signedAmount ? undefined : item.amount,
          amount: altered,
          digest,
          localVerified: checkBill(item, digest),
        };
      })
    );
  }

  const markSettled = (items, hash = "") => {
    const ids = new Set(items.map((i) => i.billId));
    // The signature has done its job, and it's most of what a bill takes up in storage.
    setQueue((prev) =>
      prev.map((q) => (ids.has(q.billId) ? { ...q, settled: true, hash, publicKeyHex: "", signatureHex: "" } : q))
    );
  };

  async function settle(items) {
    setSettling(true);
    setResult(null);
    await nextPaint();
    const paid = [];
    const hashes = [];
    let failure = "";
    try {
      if (LIVE) {
        for (let i = 0; i < items.length; i += BATCH) {
          const group = items.slice(i, i + BATCH);
          const requests = group.map((b) => ({
            voucherId: b.voucherId,
            merchant: b.merchantAddr,
            amount: BigInt(b.amount),
            billId: b.billId,
            nonce: b.nonce,
            deadline: b.deadline,
            mlDsaPubKey: b.publicKeyHex,
            mlDsaSig: b.signatureHex,
          }));
          const { hash } = await send({
            contract: "vault",
            call: group.length === 1 ? "redeemVoucher" : "batchRedeemVouchers",
            args: [group.length === 1 ? requests[0] : requests],
            wallet,
            onHash: (h) => {
              const ids = new Set(group.map((b) => b.billId));
              setQueue((prev) => prev.map((q) => (ids.has(q.billId) ? { ...q, sent: h } : q)));
              setResult({ pending: h });
            },
          });
          markSettled(group, hash);
          paid.push(...group);
          hashes.push(hash);
        }
      } else {
        for (const item of items) {
          const res = await verifyMLDSA65OnChain(getBytes(item.publicKeyHex), getBytes(item.signatureHex), getBytes(item.digest));
          if (!res.valid) throw new Error(t("X Layer refused bill {code}.", { code: item.code }));
        }
        markSettled(items);
        paid.push(...items);
      }
    } catch (err) {
      failure = friendlyError(err);
    }
    // Fees are worked out per bill, matching how the vault rounds each redemption.
    const total = paid.reduce((sum, i) => sum + BigInt(i.amount), 0n);
    const fee = paid.reduce((sum, i) => sum + computeCommercialFeeSplit(BigInt(i.amount), 50n).fee, 0n);
    setResult({ error: failure, count: paid.length, gross: total, fee, net: total - fee, hashes });
    if (LIVE) await pool.reload();
    setSettling(false);
  }

  const settleLabel = () => {
    if (settling) return LIVE ? t("Settling on X Layer") : t("Checking with X Layer");
    if (!ready.length) return t("Nothing to settle");
    return ready.length === 1 ? t("Settle 1 bill") : t("Settle {count} bills", { count: ready.length });
  };

  return (
    <div className="page">
      <PageHead
        title={t("Merchant till")}
        action={
          <button type="button" className="switch" role="switch" aria-checked={offline} onClick={() => setOffline((v) => !v)}>
            <i /> {t("Work offline")}
          </button>
        }
      >
        {offline
          ? t("No connection needed. Bills are checked here and settled later.")
          : LIVE
            ? t("Each bill is paid on X Layer as soon as the customer signs.")
            : t("Each bill is checked with X Layer as soon as the customer signs.")}
      </PageHead>

      <div className="till">
        <section className="panel register">
          <label className="amount">
            <span>{t("Amount in {token}", { token: unit.symbol })}</span>
            <span className="amount-value">
              {!LIVE && <b aria-hidden="true">$</b>}
              <input inputMode="decimal" value={amount} placeholder="0" onChange={(e) => editAmount(e.target.value)} />
            </span>
          </label>
          <div className="keypad">
            {KEYS.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => pressKey(key)}
                aria-label={key === "back" ? t("Delete last digit") : key === "." ? t("Decimal point") : key}
              >
                {key === "back" ? <Delete size={22} /> : key}
              </button>
            ))}
          </div>
          <dl className="totals">
            <div>
              <dt>{t("You receive")}</dt>
              <dd>{money(split.merchantNet)}</dd>
            </div>
            <div>
              <dt>{t("Fee, 0.5%")}</dt>
              <dd>{money(split.fee)}</dd>
            </div>
          </dl>
          <Button
            variant="primary"
            className="btn-block"
            icon={QrCode}
            disabled={gross <= 0n || !addrOk || !!blocked}
            onClick={handleCreateBill}
          >
            {bill ? t("Replace bill") : t("Create bill")}
          </Button>
          {blocked && <p className="care-note">{blocked}</p>}
          {!blocked && LIVE && !pool.data && (
            <p className="care-note">{t("X Layer can't be reached. These are the last figures this till read.")}</p>
          )}
          <details className="shop" open={!addrOk || undefined}>
            <summary>
              {t("Shop details")} <span>{merchantName}</span>
            </summary>
            <Field label={t("Shop name")}>
              <input className="input" value={merchantName} onChange={(e) => setMerchantName(e.target.value)} />
            </Field>
            <Field label={t("Paid to")} error={addrOk ? "" : t("That isn't a valid address.")}>
              <input className="input code" spellCheck="false" value={merchantAddr} onChange={(e) => setMerchantAddr(e.target.value)} />
            </Field>
            {LIVE && (
              <Field label={t("Campaign number")}>
                <input className="input" inputMode="numeric" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} />
              </Field>
            )}
          </details>
        </section>

        <section ref={counterRef} className="counter" aria-label={t("Customer's phone")}>
          <div className="phone">
            <div className="phone-screen">
              {bill ? (
                <>
                  <p className="phone-shop">{bill.merchantName || t("Shop")}</p>
                  <p className="phone-amount">{money(BigInt(bill.amount))}</p>
                  {billQr ? <img src={billQr} alt={t("QR code for bill {code}", { code: bill.code })} /> : <span className="qr-blank" />}
                  <p className="phone-code">
                    {t("Bill {code}", { code: bill.code })}
                    <span>{t("Valid for 24 hours")}</span>
                  </p>
                  <Button variant="primary" className="btn-block" icon={PenLine} disabled={settling} onClick={handleCustomerSign}>
                    {t("Sign and pay")}
                  </Button>
                </>
              ) : (
                <div className="phone-idle">
                  <Sigil hash={identity.fingerprint} size={132} label={t("Pattern drawn from the customer's key")} />
                  <strong>{t("Ready to pay")}</strong>
                  <p>
                    {LIVE && voucher?.active
                      ? t("{amount} left on this voucher.", { amount: money(left > 0n ? left : 0n) })
                      : queue.length
                        ? t("Create another bill to go again.")
                        : t("Create a bill and it appears here for the customer to sign.")}
                  </p>
                </div>
              )}
            </div>
          </div>
          <p className="counter-note">{t("The customer's phone")}</p>
        </section>
      </div>

      <section className="section">
        <SectionHead
          title={t("Bills")}
          action={
            <Button variant="primary" small busy={settling} disabled={ready.length === 0 || settling} onClick={() => settle(ready)}>
              {settleLabel()}
            </Button>
          }
        >
          {t("Change the amount on a signed bill and the till spots it, even with no connection.")}
        </SectionHead>

        {result?.pending && (
          <Notice title={t("Sent. Waiting for X Layer")}>
            <TxLink hash={result.pending} />
          </Notice>
        )}
        {result?.error && (
          <Notice tone="bad" title={t("Settlement stopped")}>
            {result.error}
          </Notice>
        )}
        {result?.count > 0 && (
          <Notice
            tone="good"
            title={
              LIVE
                ? t("{amount} settled on X Layer", { amount: money(result.gross) })
                : t("X Layer accepted {amount} in bills", { amount: money(result.gross) })
            }
          >
            <p>{t("{net} to the shop and {fee} in fees.", { net: money(result.net), fee: money(result.fee) })}</p>
            {!LIVE && <p>{t("This demo checks the signatures and doesn't move money.")}</p>}
            {result.hashes.map((hash) => (
              <p key={hash}>
                <TxLink hash={hash} />
              </p>
            ))}
          </Notice>
        )}

        {queue.length > 0 ? (
          <div className="table-scroll panel panel-flush">
            <table className="bills">
              <thead>
                <tr>
                  <th>{t("Bill")}</th>
                  <th className="num">{t("Amount")}</th>
                  <th className="num">{t("To shop")}</th>
                  <th>{t("Status")}</th>
                  <th>
                    <span className="sr-only">{t("Test")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {queue.map((item) => (
                  <tr key={item.billId}>
                    <td data-label={t("Bill")}>
                      <span className="bill-id">
                        <Sigil hash={item.sigilHash} size={36} tone={item.localVerified ? "green" : "red"} />
                        {item.code}
                      </span>
                    </td>
                    <td data-label={t("Amount")} className="num">
                      {item.signedAmount && <s>{money(BigInt(item.signedAmount))}</s>} {money(BigInt(item.amount))}
                    </td>
                    <td data-label={t("To shop")} className="num">
                      {item.localVerified ? money(computeCommercialFeeSplit(BigInt(item.amount), 50n).merchantNet) : t("Nothing")}
                    </td>
                    <td data-label={t("Status")}>
                      <Tag tone={item.settled ? "green" : isStale(item) ? "plain" : item.localVerified ? "amber" : "red"}>
                        {item.settled
                          ? LIVE
                            ? t("Paid")
                            : t("Accepted")
                          : isStale(item)
                            ? expired.includes(item)
                              ? t("Expired")
                              : t("Out of date")
                            : item.localVerified
                              ? t("Signed, waiting")
                              : t("Blocked, amount changed")}
                      </Tag>
                    </td>
                    <td className="cell-action">
                      {!item.settled && !isStale(item) && (
                        <Button small disabled={settling} onClick={() => handleTamper(item.billId)}>
                          {item.localVerified ? t("Change amount") : t("Undo change")}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">{t("Signed bills appear here. Create your first one above.")}</p>
        )}
      </section>
    </div>
  );
}
