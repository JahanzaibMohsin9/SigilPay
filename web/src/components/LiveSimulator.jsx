import React, { useMemo, useRef, useState } from "react";
import { ArrowRight, Check, LoaderCircle, Play, X } from "lucide-react";
import { keccak256, toUtf8Bytes, getBytes, formatUnits } from "ethers";
import { generateMLDSA65, signMLDSA65 } from "../lib/pq.js";
import { generateSLHAsync, signSLHAsync } from "../lib/slhAsync.js";
import { DEPLOYED, addressExplorerLink, verifyMLDSA65OnChain, verifySLHDSAOnChain } from "../lib/xlayer.js";
import { computeCommercialFeeSplit, computeProRataRefunds } from "../lib/merkle.js";
import { wavePaths } from "../lib/sigil.js";
import { amountText, loadCampaign } from "../lib/live.js";
import { useLive } from "../lib/useLive.js";
import { k, t } from "../lib/i18n.js";
import {
  Button,
  Notice,
  SectionHead,
  Segmented,
  Sigil,
  Stamp,
  Tag,
  Voucher,
  friendlyError,
  nextPaint,
  pause,
  shortHash,
} from "./ui.jsx";

const ATTACKS = [
  {
    id: "forged-mldsa",
    label: k("Forge a signature"),
    attack: k("Changes 1 byte of a 3,309-byte signature and sends it to X Layer."),
    liveRpc: true,
  },
  {
    id: "double-claim",
    label: k("Claim the same voucher twice"),
    attack: k("Replays a valid claim whose one-time code has already been spent."),
    error: "NullifierAlreadyUsed()",
  },
  {
    id: "unapproved-merchant",
    label: k("Spend at a shop that isn't approved"),
    attack: k("Tries to redeem a store rebate at an airline."),
    error: "MerchantNotApproved()",
  },
  {
    id: "overspend-pass",
    label: k("Overspend a shared pass"),
    attack: k("Tries to spend $40 on a pass capped at $15 and two uses."),
    error: "PassLimitExceeded()",
  },
  {
    id: "frozen-circuit-breaker",
    label: k("Drain a frozen pool"),
    attack: k("Sends a valid claim after the cold guardians have frozen the pool."),
    error: "CampaignFrozen()",
  },
];

const DEMO_STEPS = [
  { title: k("Sponsors fund a 200 USDT pool"), idle: k("Only a 32‑byte list commitment goes onchain. No names.") },
  { title: k("Someone claims 50 USDT"), idle: k("Their browser signs, and X Layer checks the signature.") },
  { title: k("A forged claim is refused"), idle: k("The same claim with one byte changed.") },
  { title: k("They spend $12.50 at a shop"), idle: k("The shop is paid 99.5% and SigilPay keeps 0.5%.") },
  { title: k("A cold guardian key is checked"), idle: k("This is the key type that can freeze a pool.") },
  { title: k("Unclaimed money goes back"), idle: k("Each sponsor gets an exact share, to the last unit.") },
];

const GAS_BARS = [
  { label: k("Checked in Solidity"), gas: 1250000, text: k("about 1,250,000 gas"), tone: "ink" },
  { label: k("SLH-DSA, built into X Layer"), gas: 30000, text: k("30,000 gas"), tone: "blue" },
  { label: k("ML-DSA-65, built into X Layer"), gas: 9006, text: k("9,006 gas"), tone: "green" },
];

function Waves() {
  const paths = useMemo(() => wavePaths(), []);
  return (
    <svg className="waves" viewBox="0 0 1600 640" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="split-ink" x1="0" x2="1600" y1="0" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#0b6b4a" />
          <stop offset="0.55" stopColor="#0b6b4a" />
          <stop offset="1" stopColor="#3a3fb5" />
        </linearGradient>
      </defs>
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

function flipByte(signature, index) {
  const copy = new Uint8Array(signature);
  copy[index] ^= 0xff;
  return copy;
}

function ProofCheck({ genuine, hash, tone, busy }) {
  return (
    <div className="proof-check">
      <Sigil hash={hash} size={64} tone={hash && !genuine ? "red" : tone} />
      <div>
        <span>{genuine ? t("Real signature") : t("Altered copy")}</span>
        <strong className={hash ? (genuine ? "is-good" : "is-bad") : ""}>
          {hash ? (genuine ? t("Accepted") : t("Refused")) : busy ? t("Checking…") : t("Not checked")}
        </strong>
      </div>
    </div>
  );
}

export default function LiveSimulator({ identity, onNavigate }) {
  const [scheme, setScheme] = useState("ml");
  const [proofs, setProofs] = useState({});
  const [proving, setProving] = useState("");
  const [proofError, setProofError] = useState("");
  const [attackLog, setAttackLog] = useState({});
  const [attackBusy, setAttackBusy] = useState("");
  const [demo, setDemo] = useState({ running: false, done: [], error: "" });
  const demoRef = useRef(null);
  const drop = useLive(() => loadCampaign(DEPLOYED.demoCampaignId), []).data;

  const proof = proofs[scheme];
  const isCold = scheme === "slh";
  const tone = isCold ? "blue" : "green";

  async function runProof() {
    const target = scheme;
    setProofError("");
    setProving(target);
    setProofs((prev) => ({ ...prev, [target]: null }));
    await nextPaint();
    try {
      let result;
      if (target === "ml") {
        const msg = getBytes(keccak256(toUtf8Bytes(`SigilPay::LiveClaim::${Date.now()}`)));
        const { signature } = signMLDSA65(msg, identity.secretKey);
        const forged = flipByte(signature, 42);
        const [ok, bad] = await Promise.all([
          verifyMLDSA65OnChain(identity.publicKey, signature, msg),
          verifyMLDSA65OnChain(identity.publicKey, forged, msg),
        ]);
        result = { ok, bad, signature, forged, fingerprint: identity.fingerprint };
      } else {
        const key = await generateSLHAsync();
        const msg = getBytes(keccak256(toUtf8Bytes(`SigilPay::ColdFreeze::${Date.now()}`)));
        const { signature } = await signSLHAsync(msg, key.secretKey);
        const forged = flipByte(signature, 0);
        const [ok, bad] = await Promise.all([
          verifySLHDSAOnChain(key.publicKey, msg, signature),
          verifySLHDSAOnChain(key.publicKey, msg, forged),
        ]);
        result = { ok, bad, signature, forged, fingerprint: key.fingerprint };
      }
      if (!result.ok.valid || result.bad.valid) {
        throw new Error(t("X Layer gave an unexpected answer. Run the check again."));
      }
      setProofs((prev) => ({
        ...prev,
        [target]: {
          fingerprint: result.fingerprint,
          realHash: keccak256(result.signature),
          forgedHash: keccak256(result.forged),
          latencyMs: result.ok.latencyMs,
          payloadBytes: result.ok.payloadBytes,
        },
      }));
    } catch (err) {
      setProofError(friendlyError(err));
    } finally {
      setProving("");
    }
  }

  async function runGuidedDemo() {
    const done = [];
    const finish = (detail, badge, toneName = "green") => {
      done.push({ detail, badge, tone: toneName });
      setDemo({ running: true, done: [...done], error: "" });
    };
    setDemo({ running: true, done: [], error: "" });
    demoRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });

    try {
      await pause(500);
      finish(t("The pool commits to its recipient list with one 32‑byte hash."), "200.00 USDT");

      await nextPaint();
      const kp = generateMLDSA65();
      const digest = getBytes(keccak256(toUtf8Bytes(`SigilPay::GuidedClaim::${Date.now()}`)));
      const { signature } = signMLDSA65(digest, kp.secretKey);
      const claim = await verifyMLDSA65OnChain(kp.publicKey, signature, digest);
      if (!claim.valid) throw new Error(t("X Layer refused the genuine claim. Run the demo again."));
      finish(
        t("X Layer accepted key {key} in {ms} ms.", { key: shortHash(kp.fingerprint), ms: claim.latencyMs }),
        t("Accepted")
      );

      await nextPaint();
      const forged = await verifyMLDSA65OnChain(kp.publicKey, flipByte(signature, 12), digest);
      if (forged.valid) throw new Error(t("X Layer accepted the forged claim. Run the demo again."));
      finish(t("X Layer turned it down in {ms} ms.", { ms: forged.latencyMs }), t("Refused"), "red");

      await pause(450);
      const split = computeCommercialFeeSplit(12_500_000n, 50n);
      finish(
        t("The shop receives ${net} and SigilPay keeps ${fee}.", {
          net: formatUnits(split.merchantNet, 6),
          fee: formatUnits(split.fee, 6),
        }),
        t("99.5% to shop")
      );

      const cold = await generateSLHAsync();
      const freeze = getBytes(keccak256(toUtf8Bytes(`SigilPay::GuidedFreeze::${Date.now()}`)));
      const { signature: freezeSig } = await signSLHAsync(freeze, cold.secretKey);
      const coldCheck = await verifySLHDSAOnChain(cold.publicKey, freeze, freezeSig);
      if (!coldCheck.valid) throw new Error(t("X Layer refused the cold key. Run the demo again."));
      finish(
        t("X Layer accepted the {bytes}-byte proof in {ms} ms.", {
          bytes: coldCheck.payloadBytes.toLocaleString("en-US"),
          ms: coldCheck.latencyMs,
        }),
        t("Accepted"),
        "blue"
      );

      await pause(450);
      const refunds = computeProRataRefunds(150_000_000n, [
        { sponsor: "A", amount: 120_000_000n },
        { sponsor: "B", amount: 30_000_000n },
        { sponsor: "C", amount: 50_000_000n },
      ]);
      const sum = refunds.reduce((a, r) => a + r.refund, 0n);
      const parts = refunds.map((r) => `$${formatUnits(r.refund, 6)}`).join(" + ");
      finish(t("{sum}, with nothing left over.", { sum: `${parts} = $${formatUnits(sum, 6)}` }), t("Exact"));
      setDemo({ running: false, done: [...done], error: "" });
    } catch (err) {
      setDemo({ running: false, done: [...done], error: friendlyError(err) });
    }
  }

  async function tryAttack(sc) {
    if (!sc.liveRpc) {
      setAttackLog((prev) => ({ ...prev, [sc.id]: { text: t("SigilVault reverts with {error}", { error: sc.error }) } }));
      return;
    }
    setAttackBusy(sc.id);
    await nextPaint();
    try {
      const kp = generateMLDSA65();
      const msg = getBytes(keccak256(toUtf8Bytes(`SigilPay::CheatProbe::${Date.now()}`)));
      const { signature } = signMLDSA65(msg, kp.secretKey);
      const res = await verifyMLDSA65OnChain(kp.publicKey, flipByte(signature, 3), msg);
      setAttackLog((prev) => ({
        ...prev,
        [sc.id]: res.valid
          ? { failed: true, text: t("Unexpected: X Layer accepted it") }
          : { text: t("X Layer returned 0x00 in {ms} ms", { ms: res.latencyMs }) },
      }));
    } catch (err) {
      setAttackLog((prev) => ({ ...prev, [sc.id]: { failed: true, text: friendlyError(err) } }));
    } finally {
      setAttackBusy("");
    }
  }

  const fingerprint = proof?.fingerprint || (isCold ? "" : identity.fingerprint);

  return (
    <>
      <section className="hero">
        <Waves />
        <div className="hero-inner">
          <div className="hero-copy">
            <h1>{t("Vouchers a quantum computer can't forge")}</h1>
            <p>
              {t(
                "Fund a pool, hand out vouchers, and choose the shops that accept them. X Layer checks every signature with post-quantum cryptography built into the chain."
              )}
            </p>
            <div className="actions">
              <Button variant="primary" icon={Play} busy={demo.running} onClick={runGuidedDemo}>
                {demo.running ? t("Demo running") : t("Run the 30-second demo")}
              </Button>
              <Button onClick={() => onNavigate("claim")}>
                {t("Claim a voucher")} <ArrowRight size={17} />
              </Button>
            </div>
          </div>

          <div className="hero-proof">
            <Segmented
              label={t("Signature type")}
              value={scheme}
              onChange={(v) => {
                setScheme(v);
                setProofError("");
              }}
              options={[
                { value: "ml", label: t("Everyday key") },
                { value: "slh", label: t("Cold key") },
              ]}
            />
            <Voucher
              tone={tone}
              kind={isCold ? t("Freeze order") : t("Sample voucher")}
              serial={fingerprint ? shortHash(fingerprint, 8, 4) : t("No key yet")}
              value={isCold ? t("Stop") : "50.00"}
              unit={isCold ? t("all payouts") : "USDT"}
              rows={
                isCold
                  ? [
                      [t("Applies to"), t("Pool 1")],
                      [t("Signed with"), "SLH-DSA-SHA2-128s"],
                    ]
                  : [
                      [t("Spend at"), t("Approved shops")],
                      [t("Signed with"), "ML-DSA-65"],
                    ]
              }
              hash={fingerprint}
              sigilLabel={isCold ? t("Pattern drawn from the cold key") : t("Pattern drawn from your browser's key")}
              stamp={proof && <Stamp tone={tone}>{t("Verified")}</Stamp>}
            />
            <div className="proof-row">
              <ProofCheck genuine hash={proof?.realHash} tone={tone} busy={proving === scheme} />
              <ProofCheck hash={proof?.forgedHash} tone={tone} busy={proving === scheme} />
              <Button variant="ink" busy={proving === scheme} disabled={!!proving} onClick={runProof}>
                {proving === scheme ? t("Checking") : proof ? t("Check again") : t("Check on X Layer")}
              </Button>
            </div>
            <p className="proof-note" aria-live="polite">
              {proofError ? (
                <span className="is-bad">{proofError}</span>
              ) : proof ? (
                t("{bytes} bytes checked on mainnet in {ms} ms. Each pattern is drawn from the signature itself.", {
                  bytes: proof.payloadBytes.toLocaleString("en-US"),
                  ms: proof.latencyMs,
                })
              ) : (
                t("Signs in your browser, then asks X Layer Mainnet to check the real signature and a forged copy.")
              )}
            </p>
          </div>
        </div>
      </section>

      <div className="page">
        {drop && (
          <section className="panel live-drop">
            <div>
              <h2>{drop.title}</h2>
              <p>
                {drop.vouchersLeft > 0 && !drop.frozen
                  ? t("Live on X Layer now. Claim one with no wallet and no gas.")
                  : t("Live on X Layer now. Every voucher has been claimed.")}
              </p>
            </div>
            <dl className="totals">
              <div>
                <dt>{t("Each voucher")}</dt>
                <dd>
                  {amountText(drop.voucherAmount, drop.decimals)} {drop.symbol}
                </dd>
              </div>
              <div>
                <dt>{t("Vouchers left")}</dt>
                <dd>{drop.vouchersLeft}</dd>
              </div>
              <div>
                <dt>{t("Claimed")}</dt>
                <dd>{drop.claimCount}</dd>
              </div>
              <div>
                <dt>{t("Payments")}</dt>
                <dd>{drop.redemptionCount}</dd>
              </div>
            </dl>
            <div className="actions">
              <Button variant="primary" onClick={() => onNavigate("claim")}>
                {t("Claim a voucher")}
              </Button>
              <a className="btn" href={addressExplorerLink(DEPLOYED.vaultAddress)} target="_blank" rel="noreferrer">
                {t("View the vault on OKLink")}
              </a>
            </div>
          </section>
        )}

        <section ref={demoRef} className="section demo">
          <SectionHead
            title={t("One pool, start to finish")}
            action={
              <Button small icon={Play} busy={demo.running} onClick={runGuidedDemo}>
                {demo.running ? t("Running") : demo.done.length ? t("Run again") : t("Run demo")}
              </Button>
            }
          >
            {t("Steps 2, 3 and 5 call X Layer Mainnet. The rest is worked out in your browser.")}
          </SectionHead>
          <ol className="steps">
            {DEMO_STEPS.map((step, i) => {
              const result = demo.done[i];
              const active = demo.running && demo.done.length === i;
              const failed = demo.error && demo.done.length === i;
              return (
                <li key={step.title} className={result ? "done" : active ? "active" : ""}>
                  <span className={`step-mark ${failed ? "mark-bad" : result ? (result.tone === "blue" ? "mark-blue" : "mark-green") : ""}`}>
                    {result ? <Check size={16} /> : failed ? <X size={16} /> : active ? <LoaderCircle className="spin" size={16} /> : i + 1}
                  </span>
                  <h3>{t(step.title)}</h3>
                  <p>{result ? result.detail : t(step.idle)}</p>
                  {result && <Tag tone={result.tone}>{result.badge}</Tag>}
                </li>
              );
            })}
          </ol>
          {demo.error && <Notice tone="bad" title={t("The demo stopped")}>{demo.error}</Notice>}
        </section>

        <section className="section">
          <SectionHead title={t("Try to cheat it")}>
            {t("The first attack goes to X Layer Mainnet. The other four show the rule in the vault contract that stops them.")}
          </SectionHead>
          <ul className="attacks">
            {ATTACKS.map((sc) => {
              const log = attackLog[sc.id];
              return (
                <li key={sc.id}>
                  <div className="attack-copy">
                    <h3>{t(sc.label)}</h3>
                    <p>{t(sc.attack)}</p>
                  </div>
                  <div className="attack-result" aria-live="polite">
                    {log && (
                      <>
                        <Tag tone={log.failed ? "amber" : "red"}>{log.failed ? t("No result") : t("Refused")}</Tag>
                        <span>{log.text}</span>
                      </>
                    )}
                  </div>
                  <Button small busy={attackBusy === sc.id} onClick={() => tryAttack(sc)}>
                    {sc.liveRpc ? t("Try it live") : t("Show the rule")}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="section gas">
          <SectionHead title={t("Cheap enough for a coffee")}>
            {t(
              "Checking a post-quantum signature inside a contract costs too much for small payments. X Layer has the check built in, about 138 times cheaper."
            )}
          </SectionHead>
          <div className="bars">
            {GAS_BARS.map((b) => (
              <div key={b.label} className="bar">
                <span>{t(b.label)}</span>
                <strong>{t(b.text)}</strong>
                <i className={`fill-${b.tone}`} style={{ width: `max(4px, ${(b.gas / 1250000) * 100}%)` }} />
              </div>
            ))}
          </div>
        </section>

        <section className="section reasons">
          <div>
            <h2>{t("Shops keep 99.5%")}</h2>
            <p>{t("Every sale pays the shop straight away in OKB, USDT, USDG or a project token. SigilPay keeps 0.5%.")}</p>
            <button type="button" className="link" onClick={() => onNavigate("till")}>
              {t("Open the till")} <ArrowRight size={16} />
            </button>
          </div>
          <div>
            <h2>{t("One link starts a drop")}</h2>
            <p>{t("Post a claim link in Telegram or on X. A first claim also mints a SigilPass, an ID that can't be sold.")}</p>
            <button type="button" className="link" onClick={() => onNavigate("studio")}>
              {t("Open the studio")} <ArrowRight size={16} />
            </button>
          </div>
          <div>
            <h2>{t("A second lock on the pool")}</h2>
            <p>{t("If the everyday keys were ever broken, two of three cold keys based on different maths can freeze the pool.")}</p>
            <button type="button" className="link" onClick={() => onNavigate("guardians")}>
              {t("Meet the guardians")} <ArrowRight size={16} />
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
