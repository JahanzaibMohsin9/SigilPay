import { useEffect, useMemo, useRef, useState } from "react";
import { ZeroAddress } from "ethers";
import { Camera, KeyRound, PenLine, QrCode, X } from "lucide-react";
import { DEPLOYED, addressExplorerLink, shortAddr } from "../lib/xlayer.js";
import { ANY_ORDER } from "../lib/contracts.js";
import { LIVE, amountText, billPaid, loadCampaign, loadVoucher, loadVouchersOf, nextNonce, read, send, signBill, vaultVersion } from "../lib/live.js";
import { readPayLink, toFrames } from "../lib/checkout.js";
import { promised, refreshPayments, savePayment, savedPayments, waitingOn } from "../lib/payments.js";
import { loadSpendingPass, payWithPass, savedPasses } from "../lib/passes.js";
import { pack, storage, unpack } from "../lib/storage.js";
import { useLive } from "../lib/useLive.js";
import { t } from "../lib/i18n.js";
import Scanner, { LoopingQr } from "./Scanner.jsx";
import SpendingPasses from "./SpendingPasses.jsx";
import { Button, Field, Notice, PageHead, SectionHead, Sigil, Tag, TxLink, TxNotice, dateText, friendlyError, nextPaint } from "./ui.jsx";

const CACHE = `sigilpay.vouchers.${DEPLOYED.vaultAddress.toLowerCase()}`;
const linkInUrl = () => readPayLink(window.location.href);

/** Where a customer pays: every voucher their key holds, and any bill a shop shows them. */
export default function PayScreen({ identity, wallet, onNavigate, visible }) {
  const fingerprint = identity.fingerprint;
  const [request, setRequest] = useState(linkInUrl);
  const [scanning, setScanning] = useState(false);
  const [pasted, setPasted] = useState("");
  const [badCode, setBadCode] = useState(false);
  const [payments, setPayments] = useState(savedPayments);
  const [status, setStatus] = useState(null);
  const [shown, setShown] = useState(null);
  const [busy, setBusy] = useState("");
  const [openVoucher, setOpenVoucher] = useState("");
  const [passVersion, setPassVersion] = useState(0);
  const billRef = useRef(null);

  const wallets = useLive(async () => {
    const list = await loadVouchersOf(fingerprint);
    storage.set(CACHE, pack({ for: fingerprint, list }));
    return list;
  }, [fingerprint]);
  // With no connection, the last list this browser saw is still good enough to sign from.
  const remembered = useMemo(() => unpack(storage.get(CACHE)), [wallets.error, fingerprint]);
  const vouchers = wallets.data || (wallets.error && remembered?.for === fingerprint ? remembered.list : null);

  const target = useLive(async () => {
    if (!request || request.wrongVault) return null;
    const campaign = await loadCampaign(request.campaignId);
    const approved = campaign.openMerchants || (await read.vault.approvedMerchant(request.campaignId, request.merchantAddr));
    return { campaign, approved };
  }, [request?.billId]);

  const passes = useLive(async () => {
    if (!request) return [];
    const all = (await Promise.all(savedPasses().map((p) => loadSpendingPass(p).catch(() => null)))).filter(Boolean);
    return all.filter((p) => p.active && p.campaignId === request.campaignId && (p.merchant === ZeroAddress || p.merchant === request.merchantAddr));
  }, [request?.billId, passVersion]);

  const refresh = () =>
    Promise.all([wallets.reload(), refreshPayments().then(setPayments, () => {})]).then(() => setPassVersion((n) => n + 1));

  useEffect(() => {
    if (visible && LIVE) refreshPayments().then(setPayments, () => {});
  }, [visible]);

  // A second bill opened in this tab only changes the part after the #.
  useEffect(() => {
    const onHash = () => {
      const next = linkInUrl();
      if (next) openBill(next);
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("online", refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openBill(next) {
    setRequest(next);
    setScanning(false);
    setPasted("");
    setBadCode(false);
    setStatus(null);
    setShown(null);
    setTimeout(() => billRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
  }

  function closeBill() {
    setRequest(null);
    setStatus(null);
    setShown(null);
    if (window.location.hash) window.history.replaceState(null, "", "/?tab=pay");
  }

  function handleCode(text) {
    const next = readPayLink(text);
    if (next) openBill(next);
    else setBadCode(true);
  }

  const voucher = request && vouchers?.find((v) => String(v.campaignId) === request.campaignId);
  const campaign = target.data?.campaign || voucher?.campaign;
  const amount = request ? BigInt(request.amount) : 0n;
  const earlier = request && payments.find((p) => p.billId === request.billId);
  const held = voucher ? promised(payments.filter((p) => p !== earlier), voucher.voucherId) : 0n;
  const free = voucher ? voucher.balance - held : 0n;
  const money = (units, of) => `${amountText(units, of?.decimals ?? 18, 8)} ${of?.symbol ?? ""}`.trim();
  const paid = Boolean(status?.done) || earlier?.state === "paid";
  const pass = passes.data?.find((p) => p.left >= amount);

  let problem = "";
  if (request) {
    if (request.wrongVault) problem = t("This code is for a different SigilPay deployment.");
    else if (request.deadline <= Date.now() / 1000) problem = t("This bill has expired. Ask the shop for a new one.");
    else if (target.data && !target.data.approved) problem = t("This campaign hasn't approved that shop.");
    else if (campaign?.frozen) problem = t("The cold guardians have frozen this campaign.");
  }
  const noVoucher = !problem && vouchers && !voucher;
  const short = !problem && voucher && free < amount;

  /** Signs the bill. The same bill number can only ever be paid once, so signing twice is harmless. */
  async function sign() {
    let current = voucher;
    try {
      current = { ...voucher, ...(await loadVoucher(request.campaignId, fingerprint)) };
      if (await billPaid(voucher.voucherId, request.billId)) {
        savePayment({ ...(earlier || entryFor(0)), state: "paid" });
        throw Object.assign(new Error(t("You've already paid this bill.")), { stop: true });
      }
    } catch (err) {
      // With no connection, the saved balance has to do. The shop's till checks the rest later.
      if (err.stop) throw err;
    }
    const others = waitingOn(payments, voucher.voucherId).filter((p) => p.billId !== request.billId && p.nonce !== ANY_ORDER);
    const nonce = nextNonce(await vaultVersion(), current, others.length);
    const bill = signBill(identity, {
      campaignId: request.campaignId,
      merchant: request.merchantAddr,
      amount,
      billId: request.billId,
      nonce,
      deadline: request.deadline,
    });
    savePayment(entryFor(nonce));
    setPayments(savedPayments());
    return bill;
  }

  const entryFor = (nonce) => ({
    billId: request.billId,
    voucherId: voucher.voucherId,
    campaignId: request.campaignId,
    amount: request.amount,
    decimals: campaign?.decimals ?? 18,
    symbol: campaign?.symbol ?? "",
    shop: request.merchantName,
    merchant: request.merchantAddr,
    at: Date.now(),
    deadline: request.deadline,
    nonce: String(nonce),
    state: "signed",
  });

  async function handlePay() {
    setBusy("pay");
    setStatus(null);
    setShown(null);
    await nextPaint();
    let hash = "";
    try {
      const { digest, ...bill } = await sign();
      await send({ contract: "vault", call: "redeemVoucher", args: [bill], wallet, onHash: (h) => setStatus({ hash: (hash = h) }) });
      savePayment({ ...entryFor(bill.nonce), state: "paid", hash });
      setStatus({ hash, done: t("Paid on X Layer") });
      refresh();
    } catch (err) {
      setPayments(savedPayments());
      setStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function handleShow() {
    setBusy("show");
    setStatus(null);
    await nextPaint();
    try {
      const bill = await sign();
      setShown(toFrames({ billId: bill.billId, nonce: bill.nonce, publicKeyHex: bill.mlDsaPubKey, signatureHex: bill.mlDsaSig }));
    } catch (err) {
      setPayments(savedPayments());
      setStatus({ error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function handlePassPay() {
    setBusy("pass");
    setStatus(null);
    await nextPaint();
    let hash = "";
    try {
      await payWithPass({
        pass,
        merchant: request.merchantAddr,
        amount,
        billId: request.billId,
        deadline: request.deadline,
        wallet,
        onHash: (h) => setStatus({ hash: (hash = h) }),
      });
      setStatus({ hash, done: t("Paid on X Layer") });
      refresh();
    } catch (err) {
      setStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  if (!LIVE) {
    return (
      <div className="page">
        <PageHead title={t("Pay a shop")}>{t("Scan the code on a shop's till and sign. Your vouchers are all here.")}</PageHead>
        <Notice title={t("This copy isn't connected to the contracts")}>{t("Use the till to try a payment between two parts of one screen.")}</Notice>
      </div>
    );
  }

  const chosen = vouchers?.find((v) => v.voucherId === openVoucher) || vouchers?.[0];

  return (
    <div className="page">
      <PageHead title={t("Pay a shop")}>{t("Scan the code on a shop's till and sign. Your vouchers are all here.")}</PageHead>

      <div className="split">
        <section ref={billRef} className="panel">
          {request ? (
            <div className="bill-card">
              <div className="bill-card-top">
                <h2>{request.merchantName || t("Shop")}</h2>
                <button type="button" className="icon-btn" aria-label={t("Close this bill")} onClick={closeBill}>
                  <X size={20} />
                </button>
              </div>
              <p className="bill-amount">{campaign ? money(amount, campaign) : "…"}</p>
              <dl className="totals">
                <div>
                  <dt>{t("Paid to")}</dt>
                  <dd>
                    <a href={addressExplorerLink(request.merchantAddr)} target="_blank" rel="noreferrer">
                      {shortAddr(request.merchantAddr)}
                    </a>
                  </dd>
                </div>
                <div>
                  <dt>{t("From")}</dt>
                  <dd>{campaign?.title || t("No. {number}", { number: request.campaignId })}</dd>
                </div>
                {voucher && !paid && (
                  <div>
                    <dt>{t("Left afterwards")}</dt>
                    <dd>{free >= amount ? money(free - amount, campaign) : t("Not enough")}</dd>
                  </div>
                )}
              </dl>
              {paid ? (
                <TxNotice status={status?.done ? status : { done: t("You've already paid this bill."), hash: earlier?.hash }} />
              ) : problem ? (
                <Notice tone="bad" title={problem} />
              ) : (
                <>
                  {target.error && !voucher && <Notice tone="bad" title={friendlyError(target.error)} />}
                  {noVoucher && !pass && (
                    <Notice title={t("You have no voucher from this campaign")}>
                      <div className="actions">
                        <Button small onClick={() => onNavigate("claim")}>
                          {t("Claim a voucher")}
                        </Button>
                      </div>
                    </Notice>
                  )}
                  {short && (
                    <p className="care-note">{t("That's more than the {amount} left on the voucher.", { amount: money(free > 0n ? free : 0n, campaign) })}</p>
                  )}
                  {shown ? (
                    <div className="show-code">
                      <LoopingQr frames={shown} label={t("Your signed payment as a moving code")} />
                      <strong>{t("Hold this up to the shop's till")}</strong>
                      <p>{t("The code changes as it plays. It takes the till a few seconds to read.")}</p>
                      <Button small onClick={() => setShown(null)}>
                        {t("Done")}
                      </Button>
                    </div>
                  ) : (
                    <div className="actions">
                      <Button variant="primary" icon={PenLine} busy={busy === "pay"} disabled={!!busy || !voucher || short} onClick={handlePay}>
                        {busy === "pay" ? t("Paying the shop") : t("Sign and pay")}
                      </Button>
                      {pass && (
                        <Button icon={KeyRound} busy={busy === "pass"} disabled={!!busy} onClick={handlePassPay}>
                          {t("Pay with the shared pass")}
                        </Button>
                      )}
                      <Button icon={QrCode} busy={busy === "show"} disabled={!!busy || !voucher || short} onClick={handleShow}>
                        {t("No signal? Show a code")}
                      </Button>
                    </div>
                  )}
                  <TxNotice status={status} failTitle={t("The payment didn't go through")} />
                  <p className="care-note">{t("The shop chose its own name. Check the address if you don't know them.")}</p>
                </>
              )}
            </div>
          ) : (
            <>
              <h2>{t("Pay a bill")}</h2>
              {scanning ? (
                <Scanner onText={handleCode} onClose={() => setScanning(false)}>
                  <p>{t("Point the camera at the code on the till.")}</p>
                </Scanner>
              ) : (
                <div className="scan-idle">
                  <QrCode size={56} strokeWidth={1.25} aria-hidden="true" />
                  <Button variant="primary" icon={Camera} onClick={() => setScanning(true)}>
                    {t("Scan a shop's code")}
                  </Button>
                  <p>{t("Your phone's own camera app works too. It opens this page.")}</p>
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleCode(pasted);
                }}
              >
                <Field label={t("Or paste a payment link")} error={badCode ? t("That isn't a SigilPay bill.") : ""}>
                  <input
                    className="input code"
                    placeholder="https://"
                    autoCapitalize="none"
                    spellCheck="false"
                    value={pasted}
                    onChange={(e) => {
                      setPasted(e.target.value);
                      setBadCode(false);
                    }}
                  />
                </Field>
                <div className="actions">
                  <Button type="submit" small disabled={!pasted.trim()}>
                    {t("Open the bill")}
                  </Button>
                </div>
              </form>
            </>
          )}
        </section>

        <section className="panel">
          <h2>{t("Your vouchers")}</h2>
          {wallets.error && (
            <p className="care-note">
              {vouchers ? t("X Layer can't be reached. This is what you had last time.") : friendlyError(wallets.error)}
            </p>
          )}
          {!vouchers && !wallets.error && <p className="empty">{t("Looking for your vouchers")}</p>}
          {vouchers?.length === 0 && (
            <div className="empty">
              <p>{t("This browser's key holds no vouchers yet.")}</p>
              <Button small onClick={() => onNavigate("claim")}>
                {t("Claim a voucher")}
              </Button>
            </div>
          )}
          {vouchers?.length > 0 && (
            <ul className="held">
              {vouchers.map((v) => {
                const waiting = promised(payments, v.voucherId);
                return (
                  <li key={v.voucherId}>
                    <Sigil hash={v.voucherId} size={52} />
                    <div>
                      <strong>{money(v.balance - waiting > 0n ? v.balance - waiting : 0n, v.campaign)}</strong>
                      <p>
                        {v.campaign.title} · {t("No. {number}", { number: String(v.campaignId) })}
                      </p>
                      {waiting > 0n && <p>{t("{amount} more is promised to shops.", { amount: money(waiting, v.campaign) })}</p>}
                    </div>
                    {v.campaign.frozen ? <Tag tone="blue">{t("Frozen")}</Tag> : v.balance === 0n ? <Tag>{t("Spent")}</Tag> : waiting >= v.balance ? <Tag tone="amber">{t("Promised")}</Tag> : <Tag tone="green">{t("Ready")}</Tag>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {payments.length > 0 && (
        <section className="section">
          <SectionHead title={t("Your payments")}>{t("Kept in this browser, so you can see who you paid.")}</SectionHead>
          <ul className="history panel panel-flush">
            {payments.slice(0, 20).map((p) => (
              <li key={p.billId}>
                <div>
                  <strong>{p.shop || shortAddr(p.merchant)}</strong>
                  <p>{dateText(p.at / 1000)}</p>
                </div>
                <span className="num">{money(BigInt(p.amount), p)}</span>
                <span className="history-state">
                  {p.state === "paid" ? <Tag tone="green">{t("Paid")}</Tag> : p.state === "expired" ? <Tag>{t("Never collected")}</Tag> : <Tag tone="amber">{t("Waiting for the shop")}</Tag>}
                  {p.hash && <TxLink hash={p.hash} />}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <SpendingPasses
        identity={identity}
        wallet={wallet}
        campaign={chosen?.campaign}
        voucher={chosen}
        onChanged={refresh}
      >
        {vouchers?.length > 1 && (
          <Field label={t("Share from this voucher")}>
            <select className="input" value={chosen.voucherId} onChange={(e) => setOpenVoucher(e.target.value)}>
              {vouchers.map((v) => (
                <option key={v.voucherId} value={v.voucherId}>
                  {`${v.campaign.title}, ${money(v.balance, v.campaign)}`}
                </option>
              ))}
            </select>
          </Field>
        )}
      </SpendingPasses>
    </div>
  );
}
