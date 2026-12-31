import React, { useMemo, useRef, useState } from "react";
import { ArrowRight, Check, LoaderCircle, Play, X } from "lucide-react";
import { keccak256, toUtf8Bytes, getBytes, formatUnits } from "ethers";
import { generateMLDSA65, signMLDSA65 } from "../lib/pq.js";
import { generateSLHAsync, signSLHAsync } from "../lib/slhAsync.js";
import { verifyMLDSA65OnChain, verifySLHDSAOnChain } from "../lib/xlayer.js";
import { computeCommercialFeeSplit, computeProRataRefunds } from "../lib/merkle.js";
import { wavePaths } from "../lib/sigil.js";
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
    label: "Forge a signature",
    attack: "Changes 1 byte of a 3,309-byte signature and sends it to X Layer.",
    liveRpc: true,
  },
  {
    id: "double-claim",
    label: "Claim the same voucher twice",
    attack: "Replays a valid claim whose one-time code has already been spent.",
    error: "NullifierAlreadyUsed()",
  },
  {
    id: "unapproved-merchant",
    label: "Spend at a shop that isn't approved",
    attack: "Tries to redeem a store rebate at an airline.",
    error: "MerchantNotApproved()",
  },
  {
    id: "overspend-pass",
    label: "Overspend a shared pass",
    attack: "Tries to spend $40 on a pass capped at $15 and two uses.",
    error: "PassLimitExceeded()",
  },
  {
    id: "frozen-circuit-breaker",
    label: "Drain a frozen pool",
    attack: "Sends a valid claim after the cold guardians have frozen the pool.",
    error: "CampaignFrozen()",
  },
];

const DEMO_STEPS = [
  { title: "Sponsors fund a 200 USDT pool", idle: "Only a 32‑byte list commitment goes onchain. No names." },
  { title: "Someone claims 50 USDT", idle: "Their browser signs, and X Layer checks the signature." },
  { title: "A forged claim is refused", idle: "The same claim with one byte changed." },
  { title: "They spend $12.50 at a shop", idle: "The shop is paid 99.5% and SigilPay keeps 0.5%." },
  { title: "A cold guardian key is checked", idle: "This is the key type that can freeze a pool." },
  { title: "Unclaimed money goes back", idle: "Each sponsor gets an exact share, to the last unit." },
];

const GAS_BARS = [
  { label: "Checked in Solidity", gas: 1250000, text: "about 1,250,000 gas", tone: "ink" },
  { label: "SLH-DSA, built into X Layer", gas: 30000, text: "30,000 gas", tone: "blue" },
  { label: "ML-DSA-65, built into X Layer", gas: 9006, text: "9,006 gas", tone: "green" },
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
        <span>{genuine ? "Real signature" : "Altered copy"}</span>
        <strong className={hash ? (genuine ? "is-good" : "is-bad") : ""}>
          {hash ? (genuine ? "Accepted" : "Refused") : busy ? "Checking…" : "Not checked"}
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
        throw new Error("X Layer gave an unexpected answer. Run the check again.");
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
      finish("The pool commits to its recipient list with one 32‑byte hash.", "200.00 USDT");

      await nextPaint();
      const kp = generateMLDSA65();
      const digest = getBytes(keccak256(toUtf8Bytes(`SigilPay::GuidedClaim::${Date.now()}`)));
      const { signature } = signMLDSA65(digest, kp.secretKey);
      const claim = await verifyMLDSA65OnChain(kp.publicKey, signature, digest);
      if (!claim.valid) throw new Error("X Layer refused the genuine claim. Run the demo again.");
      finish(`X Layer accepted key ${shortHash(kp.fingerprint)} in ${claim.latencyMs} ms.`, "Accepted");

      await nextPaint();
      const forged = await verifyMLDSA65OnChain(kp.publicKey, flipByte(signature, 12), digest);
      if (forged.valid) throw new Error("X Layer accepted the forged claim. Run the demo again.");
      finish(`X Layer turned it down in ${forged.latencyMs} ms.`, "Refused", "red");

      await pause(450);
      const split = computeCommercialFeeSplit(12_500_000n, 50n);
      finish(
        `The shop receives $${formatUnits(split.merchantNet, 6)} and SigilPay keeps $${formatUnits(split.fee, 6)}.`,
        "99.5% to shop"
      );

      const cold = await generateSLHAsync();
      const freeze = getBytes(keccak256(toUtf8Bytes(`SigilPay::GuidedFreeze::${Date.now()}`)));
      const { signature: freezeSig } = await signSLHAsync(freeze, cold.secretKey);
      const coldCheck = await verifySLHDSAOnChain(cold.publicKey, freeze, freezeSig);
      if (!coldCheck.valid) throw new Error("X Layer refused the cold key. Run the demo again.");
      finish(`X Layer accepted the ${coldCheck.payloadBytes.toLocaleString()}-byte proof in ${coldCheck.latencyMs} ms.`, "Accepted", "blue");

      await pause(450);
      const refunds = computeProRataRefunds(150_000_000n, [
        { sponsor: "A", amount: 120_000_000n },
        { sponsor: "B", amount: 30_000_000n },
        { sponsor: "C", amount: 50_000_000n },
      ]);
      const sum = refunds.reduce((a, r) => a + r.refund, 0n);
      const parts = refunds.map((r) => `$${formatUnits(r.refund, 6)}`).join(" + ");
      finish(`${parts} = $${formatUnits(sum, 6)}, with nothing left over.`, "Exact");
      setDemo({ running: false, done: [...done], error: "" });
    } catch (err) {
      setDemo({ running: false, done: [...done], error: friendlyError(err) });
    }
  }

  async function tryAttack(sc) {
    if (!sc.liveRpc) {
      setAttackLog((prev) => ({ ...prev, [sc.id]: { text: `SigilVault reverts with ${sc.error}` } }));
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
          ? { failed: true, text: "Unexpected: X Layer accepted it" }
          : { text: `X Layer returned 0x00 in ${res.latencyMs} ms` },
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
            <h1>Vouchers a quantum computer can&rsquo;t forge</h1>
            <p>
              Fund a pool, hand out vouchers, and choose the shops that accept them. X Layer checks every
              signature with post-quantum cryptography built into the chain.
            </p>
            <div className="actions">
              <Button variant="primary" icon={Play} busy={demo.running} onClick={runGuidedDemo}>
                {demo.running ? "Demo running" : "Run the 30-second demo"}
              </Button>
              <Button onClick={() => onNavigate("claim")}>
                Claim a voucher <ArrowRight size={17} />
              </Button>
            </div>
          </div>

          <div className="hero-proof">
            <Segmented
              label="Signature type"
              value={scheme}
              onChange={(v) => {
                setScheme(v);
                setProofError("");
              }}
              options={[
                { value: "ml", label: "Everyday key" },
                { value: "slh", label: "Cold key" },
              ]}
            />
            <Voucher
              tone={tone}
              kind={isCold ? "Freeze order" : "Sample voucher"}
              serial={fingerprint ? shortHash(fingerprint, 8, 4) : "No key yet"}
              value={isCold ? "Stop" : "50.00"}
              unit={isCold ? "all payouts" : "USDT"}
              rows={
                isCold
                  ? [
                      ["Applies to", "Pool 1"],
                      ["Signed with", "SLH-DSA-SHA2-128s"],
                    ]
                  : [
                      ["Spend at", "Approved shops"],
                      ["Signed with", "ML-DSA-65"],
                    ]
              }
              hash={fingerprint}
              sigilLabel={isCold ? "Pattern drawn from the cold key" : "Pattern drawn from your browser's key"}
              stamp={proof && <Stamp tone={tone}>Verified</Stamp>}
            />
            <div className="proof-row">
              <ProofCheck genuine hash={proof?.realHash} tone={tone} busy={proving === scheme} />
              <ProofCheck hash={proof?.forgedHash} tone={tone} busy={proving === scheme} />
              <Button variant="ink" busy={proving === scheme} disabled={!!proving} onClick={runProof}>
                {proving === scheme ? "Checking" : proof ? "Check again" : "Check on X Layer"}
              </Button>
            </div>
            <p className="proof-note" aria-live="polite">
              {proofError ? (
                <span className="is-bad">{proofError}</span>
              ) : proof ? (
                `${proof.payloadBytes.toLocaleString()} bytes checked on mainnet in ${proof.latencyMs} ms. Each pattern is drawn from the signature itself.`
              ) : (
                "Signs in your browser, then asks X Layer Mainnet to check the real signature and a forged copy."
              )}
            </p>
          </div>
        </div>
      </section>

      <div className="page">
        <section ref={demoRef} className="section demo">
          <SectionHead
            title="One pool, start to finish"
            action={
              <Button small icon={Play} busy={demo.running} onClick={runGuidedDemo}>
                {demo.running ? "Running" : demo.done.length ? "Run again" : "Run demo"}
              </Button>
            }
          >
            Steps 2, 3 and 5 call X Layer Mainnet. The rest is worked out in your browser.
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
                  <h3>{step.title}</h3>
                  <p>{result ? result.detail : step.idle}</p>
                  {result && <Tag tone={result.tone}>{result.badge}</Tag>}
                </li>
              );
            })}
          </ol>
          {demo.error && <Notice tone="bad" title="The demo stopped">{demo.error}</Notice>}
        </section>

        <section className="section">
          <SectionHead title="Try to cheat it">
            The first attack goes to X Layer Mainnet. The other four show the rule in the vault contract that stops them.
          </SectionHead>
          <ul className="attacks">
            {ATTACKS.map((sc) => {
              const log = attackLog[sc.id];
              return (
                <li key={sc.id}>
                  <div className="attack-copy">
                    <h3>{sc.label}</h3>
                    <p>{sc.attack}</p>
                  </div>
                  <div className="attack-result" aria-live="polite">
                    {log && (
                      <>
                        <Tag tone={log.failed ? "amber" : "red"}>{log.failed ? "No result" : "Refused"}</Tag>
                        <span>{log.text}</span>
                      </>
                    )}
                  </div>
                  <Button small busy={attackBusy === sc.id} onClick={() => tryAttack(sc)}>
                    {sc.liveRpc ? "Try it live" : "Show the rule"}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="section gas">
          <SectionHead title="Cheap enough for a coffee">
            Checking a post-quantum signature inside a contract costs too much for small payments. X Layer has
            the check built in, about 138 times cheaper.
          </SectionHead>
          <div className="bars">
            {GAS_BARS.map((b) => (
              <div key={b.label} className="bar">
                <span>{b.label}</span>
                <strong>{b.text}</strong>
                <i className={`fill-${b.tone}`} style={{ width: `max(4px, ${(b.gas / 1250000) * 100}%)` }} />
              </div>
            ))}
          </div>
        </section>

        <section className="section reasons">
          <div>
            <h2>Shops keep 99.5%</h2>
            <p>Every sale pays the shop straight away in OKB, USDT, USDG or a project token. SigilPay keeps 0.5%.</p>
            <button type="button" className="link" onClick={() => onNavigate("till")}>
              Open the till <ArrowRight size={16} />
            </button>
          </div>
          <div>
            <h2>One link starts a drop</h2>
            <p>Post a claim link in Telegram or on X. A first claim also mints a SigilPass, an ID that can&rsquo;t be sold or moved.</p>
            <button type="button" className="link" onClick={() => onNavigate("studio")}>
              Open the studio <ArrowRight size={16} />
            </button>
          </div>
          <div>
            <h2>A second lock on the pool</h2>
            <p>If the everyday keys were ever broken, two of three cold keys based on different maths can freeze the pool.</p>
            <button type="button" className="link" onClick={() => onNavigate("guardians")}>
              Meet the guardians <ArrowRight size={16} />
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
