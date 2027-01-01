import { useMemo, useState } from "react";
import { Download, PlusCircle, RefreshCw } from "lucide-react";
import { ZeroAddress } from "ethers";
import { amountText, approveToken, loadSponsors, loadToken, send } from "../lib/live.js";
import { usedCodes } from "../lib/activity.js";
import { parseAmount } from "../lib/passes.js";
import { download, toCsv } from "../lib/download.js";
import { shortAddr } from "../lib/xlayer.js";
import { useLive } from "../lib/useLive.js";
import { k, t } from "../lib/i18n.js";
import { Button, CopyButton, Field, Notice, SectionHead, TxNotice, friendlyError } from "./ui.jsx";

/** Every unit that ever went in is in exactly one of these, which the contract guarantees. */
const PARTS = [
  { id: "unclaimedBalance", label: k("Waiting to be claimed"), tone: "wait" },
  { id: "totalHeldInVouchers", label: k("In people's vouchers"), tone: "held" },
  { id: "totalPaidToMerchants", label: k("Paid to shops"), tone: "paid" },
  { id: "totalFeesCollected", label: k("Fees"), tone: "fees" },
  { id: "totalRefunded", label: k("Returned to sponsors"), tone: "back" },
];

/** Where a campaign's money is, who has claimed, and ways to add money or start again. */
export default function CampaignInsights({ entry, state, roster, wallet, onConnectWallet, onNewRound, onChanged }) {
  const [topUp, setTopUp] = useState("");
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState(null);
  const [roundStatus, setRoundStatus] = useState(null);
  const [csv, setCsv] = useState(entry.next?.csv ?? entry.csv);
  const isPrivate = entry.mode === "private-merkle";
  const money = (units) => `${amountText(units, state.decimals, 8)} ${state.symbol}`;
  const over = state.expiresAt <= Date.now() / 1000;

  const claimed = useLive(
    async () => (isPrivate && roster ? usedCodes(entry.id, roster.recipients.map((r) => r.nullifier)) : []),
    [entry.id, entry.round, state.claimCount]
  );
  const sponsors = useLive(() => loadSponsors(entry.id), [entry.id, String(state.totalFunded)]);
  const waitingFor = useMemo(
    () => (isPrivate && roster && claimed.data ? roster.recipients.filter((_, i) => claimed.data[i] === false) : []),
    [isPrivate, roster, claimed.data]
  );

  const units = parseAmount(topUp, state.decimals);
  const share = (value) => (state.totalFunded > 0n ? Number((value * 10000n) / state.totalFunded) / 100 : 0);

  async function handleTopUp(e) {
    e.preventDefault();
    setBusy("fund");
    setStatus(null);
    let hash = "";
    try {
      const isToken = state.asset !== ZeroAddress;
      if (isToken) {
        const token = await loadToken(state.asset, wallet.address);
        if (token.balance < units) throw new Error(t("Your wallet doesn't have enough {token}.", { token: state.symbol }));
        await approveToken(state.asset, units, wallet);
      }
      await send({
        contract: "vault",
        call: "fundCampaign",
        args: [entry.id, units],
        wallet,
        value: isToken ? 0n : units,
        onHash: (h) => setStatus({ hash: (hash = h) }),
      });
      setStatus({ hash, done: t("{amount} added to the pool", { amount: money(units) }) });
      setTopUp("");
      onChanged();
    } catch (err) {
      setStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function handleRound() {
    setBusy("round");
    setRoundStatus(null);
    let hash = "";
    try {
      await onNewRound(entry, csv, (h) => setRoundStatus({ hash: (hash = h) }));
    } catch (err) {
      setRoundStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  function handleReport() {
    const word = { true: "claimed", false: "not claimed" };
    const rows = roster.recipients.map((r, i) => [r.name, r.refId, r.contact, word[claimed.data?.[i]] ?? "unknown"]);
    download(toCsv([["name", "id", "contact", "status"], ...rows]), "text/csv;charset=utf-8", `sigilpay-campaign-${entry.id}-report.csv`);
  }

  return (
    <section className="section">
      <SectionHead
        title={t("How it's going")}
        action={
          isPrivate &&
          claimed.data && (
            <Button small icon={Download} onClick={handleReport}>
              {t("Save who has claimed")}
            </Button>
          )
        }
      >
        {t("Read from X Layer. Who claimed is matched to your list in this browser only.")}
      </SectionHead>

      <div className="panel">
        <div className="money-bar" aria-hidden="true">
          {PARTS.filter((p) => state[p.id] > 0n).map((p) => (
            <i key={p.id} className={`money-${p.tone}`} style={{ flexGrow: share(state[p.id]) || 0.01 }} />
          ))}
        </div>
        <dl className="money-list">
          {PARTS.map((p) => (
            <div key={p.id}>
              <dt>
                <i className={`money-${p.tone}`} aria-hidden="true" />
                {t(p.label)}
              </dt>
              <dd>{money(state[p.id])}</dd>
            </div>
          ))}
        </dl>
        <dl className="totals">
          <div>
            <dt>{t("Claims")}</dt>
            <dd>{state.claimCount}</dd>
          </div>
          <div>
            <dt>{t("Payments at shops")}</dt>
            <dd>{state.redemptionCount}</dd>
          </div>
          {sponsors.data?.length > 1 && (
            <div>
              <dt>{t("Sponsors")}</dt>
              <dd>{sponsors.data.length}</dd>
            </div>
          )}
        </dl>
        {sponsors.data?.length > 1 && (
          <ul className="sponsor-list">
            {sponsors.data.map((s) => (
              <li key={s.sponsor}>
                <span className="hash">{shortAddr(s.sponsor)}</span>
                <span className="num">{money(s.amount)}</span>
              </li>
            ))}
          </ul>
        )}
        {waitingFor.length > 0 && (
          <p className="care-note">
            {t("{count} haven't claimed yet: {names}", {
              count: waitingFor.length,
              names: waitingFor.slice(0, 6).map((r) => r.name).join(", ") + (waitingFor.length > 6 ? "…" : ""),
            })}
          </p>
        )}
      </div>

      {!over && !state.refunded && (
        <div className="split">
          <form className="panel" onSubmit={handleTopUp}>
            <h2>{t("Add money")}</h2>
            <p className="panel-lead">{t("Anyone can sponsor a campaign. Unclaimed money goes back to sponsors by what each put in.")}</p>
            <Field label={t("Amount in {token}", { token: state.symbol })}>
              <input className="input" inputMode="decimal" placeholder="0" value={topUp} onChange={(e) => setTopUp(e.target.value)} />
            </Field>
            {wallet ? (
              <Button type="submit" icon={PlusCircle} busy={busy === "fund"} disabled={!!busy || !units}>
                {t("Add to the pool")}
              </Button>
            ) : (
              <Button onClick={onConnectWallet}>{t("Connect a wallet")}</Button>
            )}
            <TxNotice status={status} failTitle={t("No money was added")} />
          </form>

          <div className="panel">
            <h2>{t("Start a new round")}</h2>
            <p className="panel-lead">
              {isPrivate
                ? t("Everyone on the list gets a new code and can claim again. Codes nobody used yet stop working.")
                : t("Everyone with the link can claim again. Vouchers people already hold aren't affected.")}
            </p>
            {isPrivate && (
              <Field label={t("Who is in this round")} hint={entry.varied ? t("One person per line: name, ID, contact, amount.") : t("One person per line: name, ID, contact.")}>
                <textarea className="input code" rows={4} spellCheck="false" value={csv} onChange={(e) => setCsv(e.target.value)} />
              </Field>
            )}
            {entry.next ? (
              <Notice title={t("Waiting for two guardians")}>
                <p>{t("Send them this link. The new codes appear here once they approve it.")}</p>
                <div className="actions">
                  <CopyButton text={entry.next.link} label={t("Copy the approval link")} />
                  <Button small icon={RefreshCw} onClick={onChanged}>
                    {t("Check again")}
                  </Button>
                </div>
              </Notice>
            ) : (
              <Button icon={RefreshCw} busy={busy === "round"} disabled={!!busy || (isPrivate && !csv.trim())} onClick={handleRound}>
                {t("Start the round")}
              </Button>
            )}
            <TxNotice status={roundStatus} failTitle={t("The round didn't start")} />
          </div>
        </div>
      )}
    </section>
  );
}
