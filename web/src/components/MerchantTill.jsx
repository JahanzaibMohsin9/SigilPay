import React, { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { Camera, CheckCircle2, Delete, Download, PenLine, QrCode, RotateCcw, Trash2 } from "lucide-react";
import { Interface, ZeroAddress, getBytes, keccak256, parseUnits, formatUnits } from "ethers";
import { verifyMLDSA65Local } from "../lib/pq.js";
import { ANY_ORDER, SIGIL_VAULT_ABI, computeRedeemDigest, computeVoucherId } from "../lib/contracts.js";
import { computeCommercialFeeSplit } from "../lib/merkle.js";
import { verifyMLDSA65OnChain, readAddress, DEPLOYED } from "../lib/xlayer.js";
import {
  LIVE,
  amountText,
  billNumber,
  explain,
  loadCampaign,
  loadVoucher,
  nextNonce,
  read,
  reasonFor,
  rpc,
  send,
  signBill,
  vaultVersion,
} from "../lib/live.js";
import { paymentsIn, shopWatcher } from "../lib/activity.js";
import { frameCollector, payLink, paymentFor } from "../lib/checkout.js";
import { download, toCsv } from "../lib/download.js";
import { pack, savedList, storage, unpack } from "../lib/storage.js";
import { useLive } from "../lib/useLive.js";
import { t } from "../lib/i18n.js";
import Scanner from "./Scanner.jsx";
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

const SHOP_KEY = "sigilpay.shop.v1";
const vaultEvents = new Interface(SIGIL_VAULT_ABI);
const FIRST_SHOP = { name: "X Layer Espresso & Mart", address: "0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625", campaign: String(DEPLOYED.demoCampaignId || 1) };
const savedShop = () => ({ ...FIRST_SHOP, ...(LIVE && unpack(storage.get(SHOP_KEY))) });

const savedBills = () => (LIVE ? savedList(BILLS_KEY) : []);

/** Signed bills are worth money, so they outlive a reload. Returns false if the browser refused. */
function saveBills(queue) {
  if (!LIVE) return true;
  const paid = queue.filter((q) => q.settled).slice(0, KEEP_PAID);
  const now = Date.now() / 1000;
  // A bill nobody signed is worth nothing once it has expired.
  return storage.set(BILLS_KEY, JSON.stringify(queue.filter((q) => (q.settled ? paid.includes(q) : q.signatureHex || q.deadline > now))));
}

const checkBill = (item, digest = item.digest) =>
  verifyMLDSA65Local(getBytes(item.publicKeyHex), getBytes(item.signatureHex), digest);

export default function MerchantTill({ identity, wallet, visible }) {
  const [merchantName, setMerchantName] = useState(() => savedShop().name);
  const [merchantAddr, setMerchantAddr] = useState(() => savedShop().address);
  const [campaignId, setCampaignId] = useState(() => savedShop().campaign);
  const [amount, setAmount] = useState(LIVE ? "" : "12.50");
  const [offline, setOffline] = useState(!LIVE);
  const [bill, setBill] = useState(null);
  const [billQr, setBillQr] = useState("");
  const [queue, setQueue] = useState(savedBills);
  const [result, setResult] = useState(null);
  const [settling, setSettling] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState({ got: 0, total: 0 });
  const collect = useRef(null);
  const [justPaid, setJustPaid] = useState(null);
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
  // A bill remembers its token, because the till may have moved to another campaign since.
  const money = (units, { decimals, symbol } = unit) => {
    if (LIVE) return `${amountText(units, decimals ?? unit.decimals, 8)} ${symbol ?? unit.symbol}`;
    const [whole, cents = ""] = formatUnits(units, 6).split(".");
    return `$${Number(whole).toLocaleString("en-US")}.${cents.padEnd(2, "0")}`;
  };
  const amountPattern = new RegExp(`^\\d{0,6}(\\.\\d{0,${unit.places}})?$`);

  const gross =
    amountPattern.test(amount) && /\d/.test(amount) ? parseUnits(amount.replace(/\.$/, "") || "0", unit.decimals) : 0n;
  const split = computeCommercialFeeSplit(gross, 50n);
  const voucher = known?.voucher;
  const now = Date.now() / 1000;
  const inOrder = (q) => q.nonce !== ANY_ORDER;
  const sameVoucher = (a, b) => a.voucherId === b.voucherId;
  const expired = queue.filter((q) => LIVE && !q.settled && q.deadline <= now);
  // A bill that can't be paid any more: it expired, the voucher moved on without it, for example on
  // another device, or it was signed to follow a bill that has since expired.
  const isStale = (q) =>
    LIVE &&
    !q.settled &&
    (expired.includes(q) ||
      q.refused ||
      (voucher && sameVoucher(q, voucher) && inOrder(q) && q.nonce < Number(voucher.nonce)) ||
      (inOrder(q) && expired.some((e) => inOrder(e) && e.signatureHex && sameVoucher(e, q) && e.nonce < q.nonce && q.deadline - DAY < e.deadline)));
  const signed = (q) => Boolean(q.signatureHex);
  const open = queue.filter((q) => !q.settled && signed(q) && !isStale(q));
  const mine = voucher ? open.filter((q) => sameVoucher(q, voucher)) : open;
  const queued = mine.reduce((sum, q) => sum + BigInt(q.signedAmount || q.amount), 0n);
  const left = voucher ? voucher.balance - queued : 0n;

  // What stops the shop from making a bill, and what stops this browser's own key from paying it.
  let blocked = "";
  let cannotPay = "";
  if (LIVE) {
    if (!known) blocked = pool.error ? friendlyError(pool.error) : t("Reading the voucher from X Layer.");
    else if (!known.approved) blocked = t("This campaign hasn't approved that shop.");
    else if (known.campaign.frozen) blocked = t("The cold guardians have frozen this campaign.");
    if (voucher && !voucher.active) cannotPay = t("This browser's key has no voucher here. Claim one first.");
    else if (bill && BigInt(bill.amount) > left) {
      cannotPay = t("That's more than the {amount} left on the voucher.", { amount: money(left > 0n ? left : 0n) });
    }
  }

  // Payments spend a voucher in order, so a bill can only settle after the ones signed before it.
  const good = open.filter((q) => q.localVerified).sort((a, b) => Number(a.nonce) - Number(b.nonce));
  const ready = LIVE
    ? good.filter((q) => !inOrder(q) || !open.some((other) => !other.localVerified && sameVoucher(other, q) && other.nonce < q.nonce))
    : good;

  useEffect(() => {
    setBillQr("");
    if (!bill) return;
    // On a phone the customer's screen sits below the keypad, so bring it into view.
    if (window.matchMedia("(max-width: 860px)").matches) {
      counterRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    const link = payLink(window.location.origin, bill, DEPLOYED.vaultAddress || DEMO_VAULT);
    QRCode.toDataURL(link, { width: 480, margin: 0, errorCorrectionLevel: "L" }).then(setBillQr).catch(() => {});
  }, [bill]);

  useEffect(() => {
    saveBills(queue);
  }, [queue]);

  useEffect(() => {
    if (LIVE) storage.set(SHOP_KEY, JSON.stringify({ name: merchantName, address: merchantAddr, campaign: campaignId }));
  }, [merchantName, merchantAddr, campaignId]);

  // Customers pay from their own phones, so the till watches X Layer for its bills.
  const unpaid = queue.filter((q) => LIVE && !q.settled && !expired.includes(q));
  const watching = visible && unpaid.length > 0;
  const watchFrom = unpaid.reduce((first, q) => Math.min(first, q.at ?? first), Infinity);
  const unpaidRef = useRef(unpaid);
  unpaidRef.current = unpaid;
  useEffect(() => {
    if (!watching || !shop) return undefined;
    let current = true;
    let timer;
    const look = shopWatcher(shop, Number.isFinite(watchFrom) ? watchFrom : Date.now() / 1000);
    const tick = async () => {
      const found = await look().catch(() => []);
      if (!current) return;
      for (const payment of found) {
        const item = unpaidRef.current.find((q) => paymentFor(q, payment));
        if (!item) continue;
        // The customer's own app fills in the amount, so a smaller payment doesn't settle the bill.
        if (paymentFor(item, payment) === "short") {
          setQueue((prev) => prev.map((q) => (q.billId === item.billId ? { ...q, short: String(payment.gross), hash: payment.hash } : q)));
          continue;
        }
        markSettled([item], payment.hash);
        setBill((b) => (b?.billId === item.billId ? null : b));
        setResult({ count: 1, hashes: [payment.hash], ...totalsOf([item]) });
      }
      timer = setTimeout(tick, 2500);
    };
    tick();
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, shop, watchFrom]);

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
        .then((receipt) => {
          // A batch can go through without every bill in it, so only its payments count.
          const payments = paymentsIn(receipt?.logs ?? []);
          markSettled(unsure.filter((q) => payments.some((p) => paymentFor(q, p) === "paid")), hash);
        })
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
    const next = {
      code,
      billId: billNumber(code),
      campaignId: LIVE ? id : "1",
      merchantName,
      merchantAddr: shop,
      amount: gross.toString(),
      decimals: unit.decimals,
      symbol: unit.symbol,
      at: Math.floor(Date.now() / 1000),
      deadline: Math.floor(Date.now() / 1000) + DAY,
      settled: false,
    };
    setBill(next);
    setJustPaid(null);
    setScanning(false);
    setResult(null);
    if (LIVE) setQueue((prev) => [next, ...prev]);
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

  /** Puts a signature on one of the till's bills. Returns null if it isn't this customer's or doesn't match. */
  function withSignature(from, { nonce, publicKeyHex, signatureHex }) {
    const item = {
      ...from,
      voucherId: computeVoucherId(from.campaignId, keccak256(publicKeyHex)),
      nonce,
      publicKeyHex,
      signatureHex,
      sigilHash: keccak256(signatureHex),
    };
    item.digest = digestOf(item);
    item.localVerified = checkBill(item);
    return item.localVerified ? item : null;
  }

  const accept = (item) => {
    const next = queue.some((q) => q.billId === item.billId)
      ? queue.map((q) => (q.billId === item.billId ? item : q))
      : [item, ...queue];
    setQueue(next);
    setBill(null);
    return saveBills(next);
  };

  /** Reads the moving code off a customer's phone, one QR code at a time. */
  function handleFrame(text) {
    collect.current ??= frameCollector();
    const { got, total, signed: proof } = collect.current(text);
    setScanned({ got, total });
    if (!proof) return;
    collect.current = null;
    const from = queue.find((q) => q.billId === proof.billId && !q.settled);
    const item = from && !signed(from) ? withSignature(from, proof) : null;
    setScanning(false);
    setScanned({ got: 0, total: 0 });
    if (!from) toast(t("That payment is for a bill this till doesn't have."), "bad");
    else if (signed(from)) toast(t("This till already has that payment."));
    else if (!item) toast(t("The signature doesn't match the bill. Ask the customer to sign again."), "bad");
    else if (!accept(item)) toast(t("This browser can't store bills. Settle them before you close the page."), "bad");
    else {
      toast(t("Bill {code} signed and added to your bills.", { code: item.code }));
      if (!offline) settle([...ready, item]);
    }
  }

  /** Pays the bill with the key in this browser, for trying the till without a second phone. */
  async function handleCustomerSign() {
    const waitingHere = open.filter((q) => voucher && sameVoucher(q, voucher)).length;
    const nonce = LIVE ? nextNonce(await vaultVersion(), voucher, waitingHere) : queue.length;
    const proof = signBill(identity, {
      vaultAddress: DEPLOYED.vaultAddress || DEMO_VAULT,
      campaignId: bill.campaignId,
      merchant: bill.merchantAddr,
      amount: bill.amount,
      billId: bill.billId,
      nonce,
      deadline: bill.deadline,
    });
    const item = withSignature(bill, { nonce, publicKeyHex: proof.mlDsaPubKey, signatureHex: proof.mlDsaSig });
    if (!accept(item)) toast(t("This browser can't store bills. Settle them before you close the page."), "bad");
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
    if (!items.length) return;
    setJustPaid(items.at(-1));
    const ids = new Set(items.map((i) => i.billId));
    // The signature has done its job, and it's most of what a bill takes up in storage.
    setQueue((prev) =>
      prev.map((q) => (ids.has(q.billId) ? { ...q, settled: true, hash, publicKeyHex: "", signatureHex: "" } : q))
    );
  };

  // Fees are worked out per bill, matching how the vault rounds each redemption.
  const totalsOf = (items) => {
    const total = items.reduce((sum, i) => sum + BigInt(i.amount), 0n);
    const fee = items.reduce((sum, i) => sum + computeCommercialFeeSplit(BigInt(i.amount), 50n).fee, 0n);
    return { gross: total, fee, net: total - fee };
  };

  /** Notes why the vault skipped a bill, and returns the ones it paid. */
  function markSkipped(items, receipt) {
    const reasons = new Map();
    for (const log of receipt.logs) {
      const parsed = vaultEvents.parseLog(log);
      if (parsed?.name === "BillSkipped") reasons.set(parsed.args.billId, reasonFor(parsed.args.reason));
    }
    return noteProblems(items, reasons);
  }

  /**
   * Writes the reason beside each refused bill and returns the others. "Already settled" isn't proof
   * that this shop was paid: a customer can use one bill number twice. Only a payment's record is.
   */
  function noteProblems(items, reasons) {
    setQueue((prev) => prev.map((q) => (reasons.has(q.billId) ? { ...q, refused: reasons.get(q.billId).message } : q)));
    return items.filter((i) => !reasons.has(i.billId));
  }

  const requestOf = (b) => ({
    voucherId: b.voucherId,
    merchant: b.merchantAddr,
    amount: BigInt(b.amount),
    billId: b.billId,
    nonce: b.nonce,
    deadline: b.deadline,
    mlDsaPubKey: b.publicKeyHex,
    mlDsaSig: b.signatureHex,
  });

  /** Asks X Layer about each bill by itself, notes why some are refused and returns the others. */
  async function withoutRefused(items) {
    const problems = new Map();
    for (const item of items) {
      try {
        await read.vault.redeemVoucher.staticCall(requestOf(item));
      } catch (err) {
        const { code, message } = explain(err);
        // A bill that has to follow another looks wrong by itself. No code means the connection failed.
        if (code && !["InvalidNonce", "UPSTREAM"].includes(code)) problems.set(item.billId, { code, message });
      }
    }
    return noteProblems(items, problems);
  }

  async function settle(items) {
    setSettling(true);
    setResult(null);
    await nextPaint();
    const paid = [];
    const hashes = [];
    let failure = "";
    try {
      if (LIVE) {
        // The newer vault pays the bills it can and skips the rest. The first one needs all of them to be good.
        const canSkip = (await vaultVersion()) >= 2;
        const settleGroup = async (group) => {
          const requests = group.map(requestOf);
          let sent;
          try {
            sent = await send({
              contract: "vault",
              call: canSkip ? "settleBills" : group.length === 1 ? "redeemVoucher" : "batchRedeemVouchers",
              args: [!canSkip && group.length === 1 ? requests[0] : requests],
              wallet,
              onHash: (h) => {
                const ids = new Set(group.map((b) => b.billId));
                setQueue((prev) => prev.map((q) => (ids.has(q.billId) ? { ...q, sent: h } : q)));
                setResult({ pending: h });
              },
            });
          } catch (err) {
            // Leaves out the bills that can't be paid, and tries the others again without them.
            const rest = await withoutRefused(group);
            if (rest.length === group.length) throw err;
            return rest.length ? settleGroup(rest) : undefined;
          }
          const done = canSkip ? markSkipped(group, sent.receipt) : group;
          markSettled(done, sent.hash);
          paid.push(...done);
          hashes.push(sent.hash);
        };
        for (let i = 0; i < items.length; i += BATCH) await settleGroup(items.slice(i, i + BATCH));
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
    setResult({ error: failure, count: paid.length, skipped: items.length - paid.length, hashes, ...totalsOf(paid) });
    if (LIVE) await pool.reload();
    setSettling(false);
  }

  function handleRetry({ refused, ...item }) {
    setQueue((prev) => prev.map((q) => (q.billId === item.billId ? item : q)));
    settle([item]);
  }

  function removeBill(item) {
    setQueue((prev) => prev.filter((q) => q.billId !== item.billId));
    setBill((b) => (b?.billId === item.billId ? null : b));
  }

  /** The day's bills as a spreadsheet, for the shop's books. */
  function handleExport() {
    const rows = queue.map((q) => [
      q.code,
      new Date((q.at ?? q.deadline - DAY) * 1000).toISOString(),
      formatUnits(q.amount, q.decimals ?? unit.decimals),
      q.symbol ?? unit.symbol,
      formatUnits(computeCommercialFeeSplit(BigInt(q.amount), 50n).fee, q.decimals ?? unit.decimals),
      billState(q).label,
      q.hash || "",
    ]);
    download(
      toCsv([["bill", "time", "amount", "token", "fee", "status", "transaction"], ...rows]),
      "text/csv;charset=utf-8",
      `sigilpay-bills-${new Date().toISOString().slice(0, 10)}.csv`
    );
  }

  function billState(item) {
    if (item.settled) return { tone: "green", label: LIVE ? t("Paid") : t("Accepted") };
    if (item.short) return { tone: "red", label: t("Paid only {amount}", { amount: money(BigInt(item.short), item) }) };
    if (expired.includes(item)) return { tone: "plain", label: t("Expired") };
    if (!signed(item)) return { tone: "blue", label: t("Waiting for the customer") };
    if (item.refused) return { tone: "red", label: item.refused };
    if (isStale(item)) return { tone: "plain", label: t("Out of date") };
    return item.localVerified ? { tone: "amber", label: t("Signed, waiting") } : { tone: "red", label: t("Blocked, amount changed") };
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

        <section ref={counterRef} className="counter" aria-label={LIVE ? t("Customer display") : t("Customer's phone")}>
          <div className="phone">
            <div className="phone-screen">
              {scanning ? (
                <Scanner
                  onText={handleFrame}
                  onClose={() => {
                    setScanning(false);
                    setScanned({ got: 0, total: 0 });
                  }}
                >
                  <p role="status">
                    {scanned.total
                      ? t("Reading the payment, {got} of {total}", { got: scanned.got, total: scanned.total })
                      : t("Point the camera at the moving code on the customer's phone.")}
                  </p>
                </Scanner>
              ) : bill ? (
                <>
                  <p className="phone-shop">{bill.merchantName || t("Shop")}</p>
                  <p className="phone-amount">{money(BigInt(bill.amount), bill)}</p>
                  {billQr ? <img src={billQr} alt={t("QR code for bill {code}", { code: bill.code })} /> : <span className="qr-blank" />}
                  <p className="phone-code">
                    {t("Bill {code}", { code: bill.code })}
                    <span>{t("Valid for 24 hours")}</span>
                  </p>
                  {LIVE ? (
                    <>
                      <p className="phone-wait" role="status">
                        {offline ? t("Ask the customer to scan this, then scan their code.") : t("Waiting for the customer to scan and pay")}
                      </p>
                      <Button small className="btn-block" icon={Camera} onClick={() => setScanning(true)}>
                        {t("Scan the customer's code")}
                      </Button>
                      <button type="button" className="link" disabled={settling || !!cannotPay} onClick={handleCustomerSign}>
                        {cannotPay || t("No second phone? Pay with this browser's key")}
                      </button>
                    </>
                  ) : (
                    <Button variant="primary" className="btn-block" icon={PenLine} disabled={settling} onClick={handleCustomerSign}>
                      {t("Sign and pay")}
                    </Button>
                  )}
                </>
              ) : LIVE && justPaid ? (
                <div className="phone-idle phone-paid" role="status">
                  <CheckCircle2 size={84} strokeWidth={1.5} aria-hidden="true" />
                  <strong>{t("Paid")}</strong>
                  <p>{money(BigInt(justPaid.amount), justPaid)}</p>
                </div>
              ) : (
                <div className="phone-idle">
                  <Sigil hash={identity.fingerprint} size={132} label={t("Pattern drawn from the customer's key")} />
                  <strong>{t("Ready to pay")}</strong>
                  <p>
                    {LIVE
                      ? t("Create a bill and its code appears here for the customer to scan.")
                      : queue.length
                        ? t("Create another bill to go again.")
                        : t("Create a bill and it appears here for the customer to sign.")}
                  </p>
                </div>
              )}
            </div>
          </div>
          <p className="counter-note">{LIVE ? t("Turn this towards the customer") : t("The customer's phone")}</p>
        </section>
      </div>

      <section className="section">
        <SectionHead
          title={t("Bills")}
          action={
            <div className="actions">
              {LIVE && queue.length > 0 && (
                <Button small icon={Download} onClick={handleExport}>
                  {t("Save as a spreadsheet")}
                </Button>
              )}
              <Button variant="primary" small busy={settling} disabled={ready.length === 0 || settling} onClick={() => settle(ready)}>
                {settleLabel()}
              </Button>
            </div>
          }
        >
          {LIVE
            ? t("Bills signed offline wait here until you settle them. A signed bill is a promise: it can still fail if the customer spends the money elsewhere first.")
            : t("Change the amount on a signed bill and the till spots it, even with no connection.")}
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
        {result?.count === 0 && !result.error && (
          <Notice tone="bad" title={t("None of those bills were paid")}>
            {t("The list below says why.")}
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
            {result.skipped > 0 && !result.error && <p>{t("{count} couldn't be paid. The list below says why.", { count: result.skipped })}</p>}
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
                        <Sigil hash={item.sigilHash} size={36} tone={signed(item) && !item.localVerified && !item.settled ? "red" : "green"} />
                        {item.code}
                      </span>
                    </td>
                    <td data-label={t("Amount")} className="num">
                      {item.signedAmount && <s>{money(BigInt(item.signedAmount), item)}</s>} {money(BigInt(item.amount), item)}
                    </td>
                    <td data-label={t("To shop")} className="num">
                      {item.localVerified || !signed(item) ? money(computeCommercialFeeSplit(BigInt(item.amount), 50n).merchantNet, item) : t("Nothing")}
                    </td>
                    <td data-label={t("Status")}>
                      <Tag tone={billState(item).tone}>{billState(item).label}</Tag>
                    </td>
                    <td className="cell-action">
                      {LIVE && !item.settled && (!signed(item) || isStale(item)) && (
                        <div className="actions">
                          {!signed(item) && !expired.includes(item) && bill?.billId !== item.billId && (
                            <Button small icon={QrCode} onClick={() => setBill(item)}>
                              {t("Show code")}
                            </Button>
                          )}
                          {item.refused && !expired.includes(item) && (
                            <Button small icon={RotateCcw} disabled={settling} onClick={() => handleRetry(item)}>
                              {t("Try again")}
                            </Button>
                          )}
                          <Button small icon={Trash2} onClick={() => removeBill(item)}>
                            {t("Remove")}
                          </Button>
                        </div>
                      )}
                      {item.hash && <TxLink hash={item.hash} />}
                      {!LIVE && !item.settled && (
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
