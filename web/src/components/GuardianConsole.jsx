import React, { useCallback, useEffect, useState } from "react";
import { Check, Lock, LockOpen, RefreshCw, Store } from "lucide-react";
import { solidityPackedKeccak256, getBytes } from "ethers";
import { generateMLDSA65, signMLDSA65 } from "../lib/pq.js";
import { generateSLHAsync, signSLHAsync } from "../lib/slhAsync.js";
import { verifyMLDSA65OnChain, verifySLHDSAOnChain, DEPLOYED } from "../lib/xlayer.js";
import { computeGuardianDigest } from "../lib/contracts.js";
import { Button, Hash, Notice, PageHead, Sigil, friendlyError, nextPaint } from "./ui.jsx";

const VAULT = DEPLOYED.vaultAddress || "0x0000000000000000000000000000000000005161";

function KeyPicker({ keys, names, tone, picked, onToggle, disabled }) {
  return (
    <div className={`guardians guardians-${tone}`} role="group" aria-label="Choose who signs">
      {names.map((name, i) => {
        const on = picked.includes(i);
        return (
          <button key={name} type="button" aria-pressed={on} disabled={disabled || !keys} onClick={() => onToggle(i)}>
            <span className="guardian-check">{on && <Check size={14} />}</span>
            <Sigil hash={keys?.[i].fingerprint} size={72} tone={tone} />
            <strong>{name}</strong>
            {keys ? <Hash value={keys[i].fingerprint} head={6} tail={4} /> : <span className="hash">Creating…</span>}
          </button>
        );
      })}
    </div>
  );
}

const toggle = (setter) => (i) =>
  setter((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i].sort()));

export default function GuardianConsole() {
  const [quorum, setQuorum] = useState(null);
  const [setupError, setSetupError] = useState("");
  const [dailyPicked, setDailyPicked] = useState([0, 2]);
  const [coldPicked, setColdPicked] = useState([0, 1]);
  const [daily, setDaily] = useState(null);
  const [cold, setCold] = useState(null);
  const [busy, setBusy] = useState("");
  const [frozen, setFrozen] = useState(false);

  const createKeys = useCallback(async () => {
    setQuorum(null);
    setDaily(null);
    setCold(null);
    setSetupError("");
    setFrozen(false);
    await nextPaint();
    try {
      const slh = await Promise.all([generateSLHAsync(), generateSLHAsync(), generateSLHAsync()]);
      setQuorum({ ml: [generateMLDSA65(), generateMLDSA65(), generateMLDSA65()], slh });
    } catch (err) {
      setSetupError(friendlyError(err));
    }
  }, []);

  useEffect(() => {
    createKeys();
  }, [createKeys]);

  async function approveShop() {
    setBusy("daily");
    setDaily(null);
    await nextPaint();
    try {
      const actionHash = solidityPackedKeccak256(
        ["string", "address", "bool"],
        ["SET_MERCHANT", "0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625", true]
      );
      const msg = getBytes(computeGuardianDigest({ vaultAddress: VAULT, campaignId: 1, nonce: 0, actionHash }));
      const checks = await Promise.all(
        dailyPicked.map((i) =>
          verifyMLDSA65OnChain(quorum.ml[i].publicKey, signMLDSA65(msg, quorum.ml[i].secretKey).signature, msg)
        )
      );
      if (!checks.every((c) => c.valid)) throw new Error("X Layer refused one of the signatures.");
      setDaily({ count: checks.length, latencyMs: Math.max(...checks.map((c) => c.latencyMs)) });
    } catch (err) {
      setDaily({ error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function toggleFreeze() {
    setBusy("cold");
    setCold(null);
    try {
      const next = !frozen;
      const actionHash = solidityPackedKeccak256(["string", "bool"], ["COLD_SET_FROZEN", next]);
      const msg = getBytes(computeGuardianDigest({ vaultAddress: VAULT, campaignId: 1, nonce: 1, actionHash }));
      const checks = await Promise.all(
        coldPicked.map(async (i) => {
          const { signature } = await signSLHAsync(msg, quorum.slh[i].secretKey);
          return verifySLHDSAOnChain(quorum.slh[i].publicKey, msg, signature);
        })
      );
      if (!checks.every((c) => c.valid)) throw new Error("X Layer refused one of the signatures.");
      setFrozen(next);
      setCold({ next, count: checks.length, latencyMs: Math.max(...checks.map((c) => c.latencyMs)) });
    } catch (err) {
      setCold({ error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  const needDaily = 2 - dailyPicked.length;
  const needCold = 2 - coldPicked.length;
  const need = (n) => `Pick ${n} more ${n === 1 ? "guardian" : "guardians"}`;

  return (
    <div className="page">
      <PageHead
        title="Guardians"
        action={
          <Button small icon={RefreshCw} disabled={!quorum || !!busy} onClick={createKeys}>
            New keys
          </Button>
        }
      >
        Two kinds of key protect each pool. Breaking one doesn&rsquo;t break the other.
      </PageHead>

      <div className={`pool-state ${frozen ? "is-frozen" : ""}`} role="status">
        {frozen ? <Lock size={28} /> : <LockOpen size={28} />}
        <div>
          <strong>{frozen ? "Demo pool is frozen" : "Demo pool is open"}</strong>
          <p>{frozen ? "Claims and payments are stopped until two cold keys reopen it." : "Claims and payments are going through."}</p>
        </div>
      </div>

      {setupError && (
        <Notice tone="bad" title="The keys weren't created">
          {setupError}
        </Notice>
      )}

      <div className="split">
        <section className="panel tier tier-green">
          <h2>Everyday keys</h2>
          <p className="panel-lead">Approve shops, cancel lost vouchers and open new payment rounds.</p>
          <KeyPicker
            keys={quorum?.ml}
            names={["Guardian 1", "Guardian 2", "Guardian 3"]}
            tone="green"
            picked={dailyPicked}
            onToggle={toggle(setDailyPicked)}
            disabled={!!busy}
          />
          <Button
            variant="primary"
            className="btn-block"
            icon={Store}
            busy={busy === "daily"}
            disabled={!quorum || !!busy || needDaily > 0}
            onClick={approveShop}
          >
            {busy === "daily" ? "Checking with X Layer" : needDaily > 0 ? need(needDaily) : "Approve a shop"}
          </Button>
          {daily?.error && <Notice tone="bad" title="The shop wasn't approved">{daily.error}</Notice>}
          {daily && !daily.error && (
            <Notice tone="good" title="Shop approved">
              X Layer accepted {daily.count} signatures in {daily.latencyMs} ms.
            </Notice>
          )}
          <p className="spec">ML-DSA-65, 9,006 gas for each check</p>
        </section>

        <section className="panel tier tier-blue">
          <h2>Cold keys</h2>
          <p className="panel-lead">Freeze the pool in an emergency or replace everyday keys.</p>
          <KeyPicker
            keys={quorum?.slh}
            names={["Cold key 1", "Cold key 2", "Cold key 3"]}
            tone="blue"
            picked={coldPicked}
            onToggle={toggle(setColdPicked)}
            disabled={!!busy}
          />
          <Button
            variant="blue"
            className="btn-block"
            icon={frozen ? LockOpen : Lock}
            busy={busy === "cold"}
            disabled={!quorum || !!busy || needCold > 0}
            onClick={toggleFreeze}
          >
            {busy === "cold" ? "Signing, this takes a few seconds" : needCold > 0 ? need(needCold) : frozen ? "Reopen the pool" : "Freeze the pool"}
          </Button>
          {cold?.error && <Notice tone="bad" title="Nothing changed">{cold.error}</Notice>}
          {cold && !cold.error && (
            <Notice tone="good" title={cold.next ? "Pool frozen" : "Pool reopened"}>
              X Layer accepted {cold.count} signatures in {cold.latencyMs} ms.
            </Notice>
          )}
          <p className="spec">SLH-DSA-SHA2-128s, 30,000 gas for each check</p>
        </section>
      </div>
    </div>
  );
}
