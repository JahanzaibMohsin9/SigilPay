import React, { useState } from "react";
import { Check, LoaderCircle, Play, X } from "lucide-react";
import { formatEther, formatUnits, keccak256, toUtf8Bytes, getBytes } from "ethers";
import { computeProRataRefunds } from "../lib/merkle.js";
import { LIVE, amountText, loadCampaign, loadSponsors, read } from "../lib/live.js";
import { useLive } from "../lib/useLive.js";
import { k, t } from "../lib/i18n.js";
import {
  DEPLOYED,
  XLAYER_MAINNET,
  addressExplorerLink,
  fetchNetworkStatus,
  shortAddr,
  verifyMLDSA65OnChain,
  verifySLHDSAOnChain,
} from "../lib/xlayer.js";
import { generateMLDSA65, signMLDSA65 } from "../lib/pq.js";
import { generateSLHAsync, signSLHAsync } from "../lib/slhAsync.js";
import { Button, Field, Notice, PageHead, SectionHead, Tag, friendlyError, nextPaint } from "./ui.jsx";

const SPONSORS = [
  { sponsor: k("Brand treasury"), amount: 1500000000000000000n },
  { sponsor: k("Pump.fun creator"), amount: 333333333333333333n },
  { sponsor: k("Ecosystem grant"), amount: 500000000000000000n },
];

const totalFunded = SPONSORS.reduce((a, b) => a + b.amount, 0n);
const claimed = 500000000000000000n;
const paidMerchants = 298500000000000000n; // 0.30 OKB gross less the 0.5% fee
const feesCollected = 1500000000000000n;
const unclaimed = totalFunded - claimed;
const sampleRefunds = computeProRataRefunds(unclaimed, SPONSORS);
const sampleRefundSum = sampleRefunds.reduce((a, r) => a + r.refund, 0n);

const SAMPLE = {
  sponsors: SPONSORS,
  symbol: "OKB",
  decimals: 18,
  totalFunded,
  unclaimed,
  held: claimed - paidMerchants - feesCollected,
  paid: paidMerchants,
  fees: feesCollected,
  refunded: 0n,
};
const sum = (l) => l.unclaimed + l.held + l.paid + l.fees + l.refunded;

/** The same figures for a real campaign, read from the vault. */
async function loadLedger(id) {
  const [c, sponsors, invariant] = await Promise.all([
    loadCampaign(id),
    loadSponsors(id),
    read.vault.checkAccountingInvariant(id),
  ]);
  return {
    title: c.title,
    sponsors,
    symbol: c.symbol,
    decimals: c.decimals,
    totalFunded: c.totalFunded,
    unclaimed: c.unclaimedBalance,
    held: c.totalHeldInVouchers,
    paid: c.totalPaidToMerchants,
    fees: c.totalFeesCollected,
    refunded: c.totalRefunded,
    invariant: invariant.ok,
    ended: c.expiresAt <= Date.now() / 1000,
  };
}

const partsOf = (l) => [
  { label: k("Not claimed yet"), amount: l.unclaimed, tone: "mint" },
  { label: k("Held in vouchers"), amount: l.held, tone: "blue" },
  { label: k("Paid to shops"), amount: l.paid, tone: "green" },
  { label: k("Fees"), amount: l.fees, tone: "ink" },
  ...(l.refunded ? [{ label: k("Returned to sponsors"), amount: l.refunded, tone: "mint" }] : []),
];

const share = (amount, whole) => (whole ? (Number(amount) / Number(whole)) * 100 : 0);
const flip = (signature) => {
  const copy = new Uint8Array(signature);
  copy[0] ^= 0xff;
  return copy;
};

const digest = () => getBytes(keccak256(toUtf8Bytes("SigilPay::BrowserJudge::v1")));
const answer = (ok, bad) => ({
  pass: ok.valid && !bad.valid,
  detail: t("Real accepted, forged refused. {bytes} bytes in {ms} ms.", {
    bytes: ok.payloadBytes.toLocaleString("en-US"),
    ms: ok.latencyMs,
  }),
});

const CHECKS = [
  {
    name: k("Connected to X Layer Mainnet"),
    about: k("Reads the chain number and latest block."),
    run: async () => {
      const net = await fetchNetworkStatus();
      return {
        pass: net.chainId === XLAYER_MAINNET.chainId,
        detail: t("Chain {chain}, block {block}, {ms} ms.", {
          chain: net.chainId,
          block: net.blockNumber.toLocaleString("en-US"),
          ms: net.latencyMs,
        }),
      };
    },
  },
  {
    name: k("Everyday signatures"),
    about: k("Sends a real and a forged ML-DSA-65 signature."),
    run: async () => {
      const msg = digest();
      const key = generateMLDSA65();
      const { signature } = signMLDSA65(msg, key.secretKey);
      return answer(
        ...(await Promise.all([
          verifyMLDSA65OnChain(key.publicKey, signature, msg),
          verifyMLDSA65OnChain(key.publicKey, flip(signature), msg),
        ]))
      );
    },
  },
  {
    name: k("Cold signatures"),
    about: k("Sends a real and a forged SLH-DSA-SHA2-128s signature."),
    run: async () => {
      const msg = digest();
      const key = await generateSLHAsync();
      const { signature } = await signSLHAsync(msg, key.secretKey);
      return answer(
        ...(await Promise.all([
          verifySLHDSAOnChain(key.publicKey, msg, signature),
          verifySLHDSAOnChain(key.publicKey, msg, flip(signature)),
        ]))
      );
    },
  },
  {
    name: k("Refunds add up"),
    about: k("Splits unclaimed money between three sample sponsors."),
    run: async () => ({
      pass: sampleRefundSum === unclaimed,
      detail: t("{returned} OKB returned of {unclaimed} OKB unclaimed.", {
        returned: formatEther(sampleRefundSum),
        unclaimed: formatEther(unclaimed),
      }),
    }),
  },
  LIVE
    ? {
        name: k("The live pool balances"),
        about: k("Asks the vault contract to check its own books for the public campaign."),
        run: async () => {
          const { ok, lhs } = await read.vault.checkAccountingInvariant(DEPLOYED.demoCampaignId);
          return {
            pass: ok,
            detail: t("All parts add up to {amount} units.", { amount: lhs.toString() }),
          };
        },
      }
    : {
        name: k("The pool balances"),
        about: k("Adds every part of the sample pool and compares it with what was funded."),
        run: async () => ({
          pass: sum(SAMPLE) === totalFunded,
          detail: t("All parts add up to {amount} OKB.", { amount: formatEther(totalFunded) }),
        }),
      },
];

export default function AuditReport() {
  const [results, setResults] = useState([]);
  const [running, setRunning] = useState(-1);
  const [campaignId, setCampaignId] = useState(String(DEPLOYED.demoCampaignId || 1));
  const id = campaignId.trim();
  const pool = useLive(async () => (/^\d{1,18}$/.test(id) ? loadLedger(id) : null), [id]);

  async function runChecks() {
    setResults([]);
    for (let i = 0; i < CHECKS.length; i++) {
      setRunning(i);
      await nextPaint();
      let outcome;
      try {
        outcome = await CHECKS[i].run();
      } catch (err) {
        outcome = { pass: false, detail: friendlyError(err) };
      }
      setResults((prev) => [...prev, outcome]);
    }
    setRunning(-1);
  }

  const finished = results.length === CHECKS.length;
  const passed = results.filter((r) => r.pass).length;

  const ledger = LIVE ? pool.data : SAMPLE;
  const refunds = ledger ? computeProRataRefunds(ledger.unclaimed, ledger.sponsors) : [];
  const refundSum = refunds.reduce((total, r) => total + r.refund, 0n);
  const balanced = ledger && sum(ledger) === ledger.totalFunded && ledger.invariant !== false;
  const exact = (units) => formatUnits(units, ledger.decimals);

  return (
    <div className="page">
      <PageHead title={t("Audit")}>
        {LIVE
          ? t("Every unit put into a pool is accounted for. These figures come straight from the vault.")
          : t("Every unit put into a pool is accounted for. This sample pool has three sponsors.")}
      </PageHead>

      {LIVE && (
        <section className="panel open-keys">
          <Field label={t("Campaign number")} error={pool.error ? friendlyError(pool.error) : ""}>
            <input className="input" inputMode="numeric" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} />
          </Field>
          <div>
            <strong>{ledger?.title || "…"}</strong>
            <p>
              {t("Vault contract")}{" "}
              <a href={addressExplorerLink(DEPLOYED.vaultAddress)} target="_blank" rel="noreferrer" className="hash">
                {shortAddr(DEPLOYED.vaultAddress)}
              </a>
            </p>
          </div>
        </section>
      )}

      {ledger && (
        <>
          <section className="panel ledger">
            <div className="ledger-head">
              <div>
                <span>{t("Funded")}</span>
                <strong>
                  {amountText(ledger.totalFunded, ledger.decimals, 4)} {ledger.symbol}
                </strong>
              </div>
              <Tag tone={balanced ? "green" : "red"}>{balanced ? t("Balanced to the last unit") : t("Doesn't balance")}</Tag>
            </div>
            <div className="ledger-bar" aria-hidden="true">
              {partsOf(ledger)
                .filter((p) => p.amount > 0n)
                .map((p) => (
                  <i key={p.label} className={`fill-${p.tone}`} style={{ flexGrow: share(p.amount, ledger.totalFunded) }} />
                ))}
            </div>
            <dl className="ledger-parts">
              {partsOf(ledger).map((p) => {
                const percent = share(p.amount, ledger.totalFunded);
                return (
                  <div key={p.label}>
                    <dt>
                      <i className={`fill-${p.tone}`} />
                      {t(p.label)}
                    </dt>
                    <dd>
                      {amountText(p.amount, ledger.decimals)} {ledger.symbol}
                    </dd>
                    <dd className="ledger-share">{percent.toFixed(percent < 1 ? 2 : 1)}%</dd>
                  </div>
                );
              })}
            </dl>
          </section>

          <section className="section">
            <SectionHead title={ledger.ended ? t("Ready to return") : t("If the campaign ended today")}>
              {t("Unclaimed money goes back to each sponsor in proportion to what they put in.")}
            </SectionHead>
            {ledger.unclaimed === 0n ? (
              <Notice title={t("There's no unclaimed money in this pool.")} />
            ) : (
              <div className="table-scroll panel panel-flush">
                <table className="refunds">
                  <thead>
                    <tr>
                      <th>{t("Sponsor")}</th>
                      <th className="num">{t("Put in ({token})", { token: ledger.symbol })}</th>
                      <th className="num">{t("Gets back ({token})", { token: ledger.symbol })}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {refunds.map((r) => (
                      <tr key={r.sponsor}>
                        <td data-label={t("Sponsor")}>
                          {LIVE ? (
                            <a className="hash" href={addressExplorerLink(r.sponsor)} target="_blank" rel="noreferrer">
                              {shortAddr(r.sponsor)}
                            </a>
                          ) : (
                            t(r.sponsor)
                          )}
                        </td>
                        <td data-label={t("Put in ({token})", { token: ledger.symbol })} className="num">
                          {exact(r.amount)}
                        </td>
                        <td data-label={t("Gets back ({token})", { token: ledger.symbol })} className="num">
                          {exact(r.refund)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td data-label={t("Sponsor")}>{t("Total")}</td>
                      <td data-label={t("Put in ({token})", { token: ledger.symbol })} className="num">
                        {exact(ledger.totalFunded)}
                      </td>
                      <td data-label={t("Gets back ({token})", { token: ledger.symbol })} className="num">
                        {exact(refundSum)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <section className="section">
        <SectionHead
          title={t("Check it yourself")}
          action={
            <Button variant="primary" small icon={Play} busy={running >= 0} onClick={runChecks}>
              {running >= 0
                ? t("Check {number} of {count}", { number: running + 1, count: CHECKS.length })
                : finished
                  ? t("Run again")
                  : t("Run five checks")}
            </Button>
          }
        >
          {t("Your browser asks {host} directly. There is no SigilPay server in between.", {
            host: new URL(XLAYER_MAINNET.rpcUrl).host,
          })}
        </SectionHead>
        <ul className="checks panel panel-flush">
          {CHECKS.map((c, i) => {
            const r = results[i];
            return (
              <li key={c.name}>
                <span className={`step-mark ${r ? (r.pass ? "mark-green" : "mark-bad") : ""}`}>
                  {r ? r.pass ? <Check size={16} /> : <X size={16} /> : running === i ? <LoaderCircle className="spin" size={16} /> : i + 1}
                </span>
                <div>
                  <h3>{t(c.name)}</h3>
                  <p>{r ? r.detail : t(c.about)}</p>
                </div>
                {r && <Tag tone={r.pass ? "green" : "red"}>{r.pass ? t("Passed") : t("Failed")}</Tag>}
              </li>
            );
          })}
        </ul>
        <p className="checks-summary" role="status">
          {finished && t("{passed} of {count} checks passed.", { passed, count: CHECKS.length })}
        </p>
      </section>
    </div>
  );
}
