import React, { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Delete, PenLine, QrCode } from "lucide-react";
import { keccak256, toUtf8Bytes, getBytes, parseUnits, formatUnits, isAddress } from "ethers";
import { signMLDSA65, verifyMLDSA65Local } from "../lib/pq.js";
import { computeRedeemDigest, computeVoucherId } from "../lib/contracts.js";
import { computeCommercialFeeSplit } from "../lib/merkle.js";
import { verifyMLDSA65OnChain, DEPLOYED } from "../lib/xlayer.js";
import { Button, Field, Notice, PageHead, SectionHead, Sigil, Tag, friendlyError, nextPaint, useToast } from "./ui.jsx";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];
const AMOUNT_PATTERN = /^\d{0,6}(\.\d{0,2})?$/;

const money = (units) => {
  const [whole, cents = ""] = formatUnits(units, 6).split(".");
  return `$${Number(whole).toLocaleString("en-US")}.${cents.padEnd(2, "0")}`;
};

export default function MerchantTill({ identity }) {
  const [merchantName, setMerchantName] = useState("X Layer Espresso & Mart");
  const [merchantAddr, setMerchantAddr] = useState("0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625");
  const [amount, setAmount] = useState("12.50");
  const [offline, setOffline] = useState(true);
  const [bill, setBill] = useState(null);
  const [billQr, setBillQr] = useState("");
  const [queue, setQueue] = useState([]);
  const [result, setResult] = useState(null);
  const [settling, setSettling] = useState(false);
  const toast = useToast();
  const counterRef = useRef(null);

  const gross = AMOUNT_PATTERN.test(amount) && /\d/.test(amount) ? parseUnits(amount.replace(/\.$/, "") || "0", 6) : 0n;
  const split = computeCommercialFeeSplit(gross, 50n);
  const addrOk = isAddress(merchantAddr.trim());
  const ready = queue.filter((q) => !q.settled && q.localVerified);

  useEffect(() => {
    setBillQr("");
    if (!bill) return;
    // On a phone the customer's screen sits below the keypad, so bring it into view.
    if (window.matchMedia("(max-width: 860px)").matches) {
      counterRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    QRCode.toDataURL(JSON.stringify(bill), { width: 400, margin: 0 }).then(setBillQr).catch(() => {});
  }, [bill]);

  function editAmount(next) {
    if (AMOUNT_PATTERN.test(next)) setAmount(next);
  }

  function pressKey(key) {
    if (key === "back") setAmount((a) => a.slice(0, -1));
    else editAmount(amount === "0" && key !== "." ? key : `${amount}${key}`);
  }

  function handleCreateBill() {
    if (gross <= 0n || !addrOk) return;
    const code = String(Math.floor(100000 + Math.random() * 900000));
    setBill({
      code,
      billId: keccak256(toUtf8Bytes(`SIGIL_BILL::${code}::${Date.now()}`)),
      merchantName,
      merchantAddr: merchantAddr.trim(),
      amount: gross.toString(),
      nonce: queue.length,
      deadline: Math.floor(Date.now() / 1000) + 86400,
    });
    setResult(null);
  }

  async function handleCustomerSign() {
    const voucherId = computeVoucherId(1, identity.fingerprint);
    const vaultAddr = DEPLOYED.vaultAddress || "0x0000000000000000000000000000000000005161";
    const digest = computeRedeemDigest({
      vaultAddress: vaultAddr,
      voucherId,
      merchant: bill.merchantAddr,
      amount: BigInt(bill.amount),
      billId: bill.billId,
      nonce: BigInt(bill.nonce),
      deadline: BigInt(bill.deadline),
    });
    const { signature } = signMLDSA65(digest, identity.secretKey);
    const item = {
      ...bill,
      voucherId,
      vaultAddr,
      digest,
      publicKey: identity.publicKey,
      signature,
      sigilHash: keccak256(signature),
      localVerified: verifyMLDSA65Local(identity.publicKey, signature, digest),
      settled: false,
    };
    setQueue((prev) => [item, ...prev]);
    setBill(null);
    if (offline) toast(`Bill ${item.code} signed and added to your bills.`);
    else await settle([item]);
  }

  /** Rewrites a queued bill to $1.00 so the local signature check can be seen catching it. */
  function handleTamper(billId) {
    setQueue((prev) =>
      prev.map((item) => {
        if (item.billId !== billId) return item;
        // A $1.00 bill needs a different target, or the edit would change nothing.
        const altered = item.amount === "1000000" ? 2_000_000n : 1_000_000n;
        const digest = computeRedeemDigest({
          vaultAddress: item.vaultAddr,
          voucherId: item.voucherId,
          merchant: item.merchantAddr,
          amount: altered,
          billId: item.billId,
          nonce: BigInt(item.nonce),
          deadline: BigInt(item.deadline),
        });
        return {
          ...item,
          signedAmount: item.amount,
          amount: altered.toString(),
          digest,
          localVerified: verifyMLDSA65Local(item.publicKey, item.signature, digest),
        };
      })
    );
  }

  async function settle(items) {
    setSettling(true);
    setResult(null);
    await nextPaint();
    try {
      let totalGross = 0n;
      for (const item of items) {
        const res = await verifyMLDSA65OnChain(item.publicKey, item.signature, getBytes(item.digest));
        if (!res.valid) throw new Error(`X Layer refused bill ${item.code}.`);
        totalGross += BigInt(item.amount);
      }
      const settledIds = new Set(items.map((i) => i.billId));
      setQueue((prev) => prev.map((q) => (settledIds.has(q.billId) ? { ...q, settled: true } : q)));
      // Fees are summed per bill, matching how the vault rounds each redemption.
      const fee = items.reduce((a, i) => a + computeCommercialFeeSplit(BigInt(i.amount), 50n).fee, 0n);
      setResult({ count: items.length, gross: totalGross, fee, net: totalGross - fee });
    } catch (err) {
      setResult({ error: friendlyError(err) });
    } finally {
      setSettling(false);
    }
  }

  return (
    <div className="page">
      <PageHead
        title="Merchant till"
        action={
          <button type="button" className="switch" role="switch" aria-checked={offline} onClick={() => setOffline((v) => !v)}>
            <i /> Work offline
          </button>
        }
      >
        {offline
          ? "No connection needed. Bills are checked here and settled later."
          : "Each bill is checked with X Layer as soon as the customer signs."}
      </PageHead>

      <div className="till">
        <section className="panel register">
          <label className="amount">
            <span>Amount in USDT</span>
            <span className="amount-value">
              <b aria-hidden="true">$</b>
              <input inputMode="decimal" value={amount} placeholder="0" onChange={(e) => editAmount(e.target.value)} />
            </span>
          </label>
          <div className="keypad">
            {KEYS.map((k) => (
              <button key={k} type="button" onClick={() => pressKey(k)} aria-label={k === "back" ? "Delete last digit" : k === "." ? "Decimal point" : k}>
                {k === "back" ? <Delete size={22} /> : k}
              </button>
            ))}
          </div>
          <dl className="totals">
            <div>
              <dt>You receive</dt>
              <dd>{money(split.merchantNet)}</dd>
            </div>
            <div>
              <dt>Fee, 0.5%</dt>
              <dd>{money(split.fee)}</dd>
            </div>
          </dl>
          <Button variant="primary" className="btn-block" icon={QrCode} disabled={gross <= 0n || !addrOk} onClick={handleCreateBill}>
            {bill ? "Replace bill" : "Create bill"}
          </Button>
          <details className="shop" open={!addrOk || undefined}>
            <summary>
              Shop details <span>{merchantName}</span>
            </summary>
            <Field label="Shop name">
              <input className="input" value={merchantName} onChange={(e) => setMerchantName(e.target.value)} />
            </Field>
            <Field label="Paid to" error={addrOk ? "" : "That isn't a valid X Layer address."}>
              <input className="input code" spellCheck="false" value={merchantAddr} onChange={(e) => setMerchantAddr(e.target.value)} />
            </Field>
          </details>
        </section>

        <section ref={counterRef} className="counter" aria-label="Customer's phone">
          <div className="phone">
            <div className="phone-screen">
              {bill ? (
                <>
                  <p className="phone-shop">{bill.merchantName || "Shop"}</p>
                  <p className="phone-amount">{money(BigInt(bill.amount))}</p>
                  {billQr ? <img src={billQr} alt={`QR code for bill ${bill.code}`} /> : <span className="qr-blank" />}
                  <p className="phone-code">
                    Bill {bill.code}
                    <span>Valid for 24 hours</span>
                  </p>
                  <Button variant="primary" className="btn-block" icon={PenLine} onClick={handleCustomerSign}>
                    Sign and pay
                  </Button>
                </>
              ) : (
                <div className="phone-idle">
                  <Sigil hash={identity.fingerprint} size={132} label="Pattern drawn from the customer's key" />
                  <strong>Ready to pay</strong>
                  <p>{queue.length ? "Create another bill to go again." : "Create a bill and it appears here for the customer to sign."}</p>
                </div>
              )}
            </div>
          </div>
          <p className="counter-note">The customer&rsquo;s phone</p>
        </section>
      </div>

      <section className="section">
        <SectionHead
          title="Bills"
          action={
            <Button variant="primary" small busy={settling} disabled={ready.length === 0} onClick={() => settle(ready)}>
              {settling ? "Checking with X Layer" : ready.length ? `Settle ${ready.length} ${ready.length === 1 ? "bill" : "bills"}` : "Nothing to settle"}
            </Button>
          }
        >
          Change the amount on a signed bill and the till spots it, even with no connection.
        </SectionHead>

        {result?.error && (
          <Notice tone="bad" title="Settlement stopped">
            {result.error}
          </Notice>
        )}
        {result && !result.error && (
          <Notice tone="good" title={`X Layer accepted ${result.count} ${result.count === 1 ? "bill" : "bills"} worth ${money(result.gross)}`}>
            {money(result.net)} to the shop and {money(result.fee)} in fees. This demo checks the signatures and doesn&rsquo;t move money.
          </Notice>
        )}

        {queue.length > 0 ? (
          <div className="table-scroll panel panel-flush">
            <table className="bills">
              <thead>
                <tr>
                  <th>Bill</th>
                  <th className="num">Amount</th>
                  <th className="num">To shop</th>
                  <th>Status</th>
                  <th>
                    <span className="sr-only">Test</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {queue.map((item) => (
                  <tr key={item.billId}>
                    <td data-label="Bill">
                      <span className="bill-id">
                        <Sigil hash={item.sigilHash} size={36} tone={item.localVerified ? "green" : "red"} />
                        {item.code}
                      </span>
                    </td>
                    <td data-label="Amount" className="num">
                      {item.signedAmount && <s>{money(BigInt(item.signedAmount))}</s>} {money(BigInt(item.amount))}
                    </td>
                    <td data-label="To shop" className="num">
                      {item.localVerified ? money(computeCommercialFeeSplit(BigInt(item.amount), 50n).merchantNet) : "Nothing"}
                    </td>
                    <td data-label="Status">
                      <Tag tone={item.settled ? "green" : item.localVerified ? "amber" : "red"}>
                        {item.settled ? "Accepted" : item.localVerified ? "Signed, waiting" : "Blocked, amount changed"}
                      </Tag>
                    </td>
                    <td className="cell-action">
                      {!item.settled && item.localVerified && (
                        <Button small disabled={settling} onClick={() => handleTamper(item.billId)}>
                          Change amount
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">Signed bills appear here. Create your first one above.</p>
        )}
      </section>
    </div>
  );
}
