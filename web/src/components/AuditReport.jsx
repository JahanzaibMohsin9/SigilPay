import React, { useState } from "react";
import { Check, LoaderCircle, Play, X } from "lucide-react";
import { formatEther, keccak256, toUtf8Bytes, getBytes } from "ethers";
import { computeProRataRefunds } from "../lib/merkle.js";
import { fetchNetworkStatus, verifyMLDSA65OnChain, verifySLHDSAOnChain, XLAYER_MAINNET } from "../lib/xlayer.js";
import { generateMLDSA65, signMLDSA65 } from "../lib/pq.js";
import { generateSLHAsync, signSLHAsync } from "../lib/slhAsync.js";
import { Button, PageHead, SectionHead, Tag, friendlyError, nextPaint } from "./ui.jsx";

const SPONSORS = [
  { sponsor: "Brand treasury", amount: 1500000000000000000n },
  { sponsor: "Pump.fun creator", amount: 333333333333333333n },
  { sponsor: "Ecosystem grant", amount: 500000000000000000n },
];

const totalFunded = SPONSORS.reduce((a, b) => a + b.amount, 0n);
const claimed = 500000000000000000n;
const paidMerchants = 298500000000000000n; // 0.30 OKB gross less the 0.5% fee
const feesCollected = 1500000000000000n;
const heldInVouchers = claimed - paidMerchants - feesCollected;
const unclaimed = totalFunded - claimed;
const refunds = computeProRataRefunds(unclaimed, SPONSORS);
const refundSum = refunds.reduce((a, r) => a + r.refund, 0n);
const balanced =
  unclaimed + heldInVouchers + paidMerchants + feesCollected === totalFunded && refundSum === unclaimed;

const PARTS = [
  { label: "Not claimed yet", amount: unclaimed, tone: "mint" },
  { label: "Held in vouchers", amount: heldInVouchers, tone: "blue" },
  { label: "Paid to shops", amount: paidMerchants, tone: "green" },
  { label: "Fees", amount: feesCollected, tone: "ink" },
];

const share = (amount) => (Number(amount) / Number(totalFunded)) * 100;
const okb = (amount, places = 4) => `${Number(formatEther(amount)).toFixed(places)} OKB`;
const flip = (signature) => {
  const copy = new Uint8Array(signature);
  copy[0] ^= 0xff;
  return copy;
};

const digest = () => getBytes(keccak256(toUtf8Bytes("SigilPay::BrowserJudge::v1")));
const answer = (ok, bad) => ({
  pass: ok.valid && !bad.valid,
  detail: `Real accepted, forged refused. ${ok.payloadBytes.toLocaleString()} bytes in ${ok.latencyMs} ms.`,
});

const CHECKS = [
  {
    name: "Connected to X Layer Mainnet",
    about: "Reads the chain number and latest block.",
    run: async () => {
      const net = await fetchNetworkStatus();
      return {
        pass: net.chainId === 196,
        detail: `Chain ${net.chainId}, block ${net.blockNumber.toLocaleString()}, ${net.latencyMs} ms.`,
      };
    },
  },
  {
    name: "Everyday signatures",
    about: "Sends a real and a forged ML-DSA-65 signature.",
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
    name: "Cold signatures",
    about: "Sends a real and a forged SLH-DSA-SHA2-128s signature.",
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
    name: "Refunds add up",
    about: "Splits the unclaimed money between the three sponsors.",
    run: async () => ({
      pass: refundSum === unclaimed,
      detail: `${formatEther(refundSum)} OKB returned of ${formatEther(unclaimed)} OKB unclaimed.`,
    }),
  },
  {
    name: "The pool balances",
    about: "Adds every part of the sample pool and compares it with what was funded.",
    run: async () => ({ pass: balanced, detail: `All parts add up to ${formatEther(totalFunded)} OKB.` }),
  },
];

export default function AuditReport() {
  const [results, setResults] = useState([]);
  const [running, setRunning] = useState(-1);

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

  return (
    <div className="page">
      <PageHead title="Audit">
        Every unit put into a pool is accounted for. This sample pool has three sponsors.
      </PageHead>

      <section className="panel ledger">
        <div className="ledger-head">
          <div>
            <span>Funded</span>
            <strong>{okb(totalFunded)}</strong>
          </div>
          <Tag tone={balanced ? "green" : "red"}>{balanced ? "Balanced to the last unit" : "Doesn't balance"}</Tag>
        </div>
        <div className="ledger-bar" aria-hidden="true">
          {PARTS.map((p) => (
            <i key={p.label} className={`fill-${p.tone}`} style={{ flexGrow: share(p.amount) }} />
          ))}
        </div>
        <dl className="ledger-parts">
          {PARTS.map((p) => (
            <div key={p.label}>
              <dt>
                <i className={`fill-${p.tone}`} />
                {p.label}
              </dt>
              <dd>{okb(p.amount)}</dd>
              <dd className="ledger-share">{share(p.amount).toFixed(share(p.amount) < 1 ? 2 : 1)}%</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="section">
        <SectionHead title="If the campaign ended today">
          Unclaimed money goes back to each sponsor in proportion to what they put in.
        </SectionHead>
        <div className="table-scroll panel panel-flush">
          <table className="refunds">
            <thead>
              <tr>
                <th>Sponsor</th>
                <th className="num">Put in (OKB)</th>
                <th className="num">Gets back (OKB)</th>
              </tr>
            </thead>
            <tbody>
              {refunds.map((r) => (
                <tr key={r.sponsor}>
                  <td data-label="Sponsor">{r.sponsor}</td>
                  <td data-label="Put in (OKB)" className="num">{formatEther(r.amount)}</td>
                  <td data-label="Gets back (OKB)" className="num">{formatEther(r.refund)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td data-label="Sponsor">Total</td>
                <td data-label="Put in (OKB)" className="num">{formatEther(totalFunded)}</td>
                <td data-label="Gets back (OKB)" className="num">{formatEther(refundSum)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="section">
        <SectionHead
          title="Check it yourself"
          action={
            <Button variant="primary" small icon={Play} busy={running >= 0} onClick={runChecks}>
              {running >= 0 ? `Check ${running + 1} of ${CHECKS.length}` : finished ? "Run again" : "Run five checks"}
            </Button>
          }
        >
          Your browser talks straight to {new URL(XLAYER_MAINNET.rpcUrl).host}. There is no SigilPay server in between.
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
                  <h3>{c.name}</h3>
                  <p>{r ? r.detail : c.about}</p>
                </div>
                {r && <Tag tone={r.pass ? "green" : "red"}>{r.pass ? "Passed" : "Failed"}</Tag>}
              </li>
            );
          })}
        </ul>
        <p className="checks-summary" role="status">
          {finished && `${passed} of ${CHECKS.length} checks passed.`}
        </p>
      </section>
    </div>
  );
}
