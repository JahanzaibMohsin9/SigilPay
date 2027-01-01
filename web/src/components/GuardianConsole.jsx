import React, { useCallback, useEffect, useRef, useState } from "react";
import { Ban, Check, FolderOpen, Lock, LockOpen, RefreshCw, Store } from "lucide-react";
import { ZeroAddress, ZeroHash, getBytes, isHexString } from "ethers";
import { signMLDSA65 } from "../lib/pq.js";
import { signSLHAsync } from "../lib/slhAsync.js";
import { createGuardianKeys, importGuardianKeys, signPair } from "../lib/guardianKeys.js";
import { verifyMLDSA65OnChain, verifySLHDSAOnChain, readAddress, DEPLOYED } from "../lib/xlayer.js";
import { computeGuardianDigest } from "../lib/contracts.js";
import { LIVE, SendError, loadCampaign, savedCampaigns, send } from "../lib/live.js";
import { guardianAction, readAsk } from "../lib/guardianActions.js";
import TeamApproval from "./TeamApproval.jsx";
import { useLive } from "../lib/useLive.js";
import { k, t } from "../lib/i18n.js";
import { Button, Field, Hash, Notice, PageHead, Segmented, Sigil, TxNotice, friendlyError, nextPaint, useToast } from "./ui.jsx";

const VAULT = DEPLOYED.vaultAddress || "0x0000000000000000000000000000000000005161";
const SAMPLE_SHOP = "0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625";
/** What two everyday keys can do, with the exact message the vault expects them to sign. */
const JOBS = {
  approve: { label: k("Approve a shop"), icon: Store, done: k("Shop approved"), fail: k("The shop wasn't approved") },
  remove: { label: k("Remove a shop"), icon: Store, done: k("Shop removed"), fail: k("The shop wasn't removed") },
  cancel: { label: k("Cancel a voucher"), icon: Ban, done: k("Voucher cancelled"), fail: k("The voucher wasn't cancelled") },
};

const DAILY_NAMES = [k("Guardian 1"), k("Guardian 2"), k("Guardian 3")];
const COLD_NAMES = [k("Cold key 1"), k("Cold key 2"), k("Cold key 3")];

function KeyPicker({ keys, names, tone, picked, onToggle, disabled }) {
  return (
    <div className={`guardians guardians-${tone}`} role="group" aria-label={t("Choose who signs")}>
      {names.map((name, i) => {
        const on = picked.includes(i);
        return (
          <button key={name} type="button" aria-pressed={on} disabled={disabled || !keys} onClick={() => onToggle(i)}>
            <span className="guardian-check">{on && <Check size={14} />}</span>
            <Sigil hash={keys?.[i].fingerprint} size={72} tone={tone} />
            <strong>{t(name)}</strong>
            {keys ? <Hash value={keys[i].fingerprint} head={6} tail={4} /> : <span className="hash">{t("Creating…")}</span>}
          </button>
        );
      })}
    </div>
  );
}

const toggle = (setter) => (i) =>
  setter((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i].sort()));

// A file from one person holds one key of each kind, so the count matters too.
const sameKeys = (keys, onchain) => keys.length === 3 && keys.every((key, i) => key.fingerprint === onchain[i]);

export default function GuardianConsole({ guardianKeys, setGuardianKeys, wallet, onConnectWallet }) {
  const toast = useToast();
  const [practiceKeys, setPracticeKeys] = useState(null);
  const [setupError, setSetupError] = useState("");
  const [myKeys, setMyKeys] = useState(null);
  const [campaignId, setCampaignId] = useState(
    () => readAsk(window.location.href)?.campaignId || savedCampaigns().find((c) => c.vault === DEPLOYED.vaultAddress)?.id || String(DEPLOYED.demoCampaignId)
  );
  const [job, setJob] = useState("approve");
  const [shop, setShop] = useState("");
  const [lost, setLost] = useState("");
  const [dailyPicked, setDailyPicked] = useState([0, 2]);
  const [coldPicked, setColdPicked] = useState([0, 1]);
  const [daily, setDaily] = useState(null);
  const [cold, setCold] = useState(null);
  const [busy, setBusy] = useState("");
  const [practiceFrozen, setPracticeFrozen] = useState(false);
  const fileRef = useRef(null);

  const id = campaignId.trim();
  const pool = useLive(async () => (/^\d{1,18}$/.test(id) ? loadCampaign(id) : null), [id]);
  const campaign = pool.data;
  // Real actions need the keys this campaign was created with. Anything else is practice.
  const inCharge = Boolean(
    guardianKeys && campaign && sameKeys(guardianKeys.ml, campaign.mlDsaGuardians) && sameKeys(guardianKeys.slh, campaign.slhDsaColdGuardians)
  );
  const quorum = inCharge ? guardianKeys : practiceKeys;
  // Someone who came to approve something real has no use for the practice keys.
  const [invited] = useState(() => Boolean(LIVE && readAsk(window.location.href)));
  const inTeam = !inCharge && Boolean(campaign) && (Boolean(myKeys) || invited);
  const real = inCharge || inTeam;
  const frozen = real ? campaign.frozen : practiceFrozen;

  const createKeys = useCallback(async () => {
    setPracticeKeys(null);
    setDaily(null);
    setCold(null);
    setSetupError("");
    setPracticeFrozen(false);
    try {
      setPracticeKeys(await createGuardianKeys());
    } catch (err) {
      setSetupError(friendlyError(err));
    }
  }, []);

  useEffect(() => {
    createKeys();
  }, [createKeys]);

  useEffect(() => {
    setDaily(null);
    setCold(null);
  }, [inCharge, id]);

  async function handleFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const keys = importGuardianKeys(await file.text());
      if (keys.ml.length === 1) {
        setMyKeys(keys);
        toast(t("Your guardian keys are open."));
        return;
      }
      setGuardianKeys(keys);
      const ok = campaign && sameKeys(keys.ml, campaign.mlDsaGuardians);
      toast(
        ok ? t("Keys opened. You can manage this campaign.") : t("Keys opened, but they belong to a different campaign. Check the number."),
        ok ? "good" : "bad"
      );
    } catch (err) {
      toast(friendlyError(err), "bad");
    }
  }

  /** Signs with two keys, then either sends the action or, in practice, checks each signature. */
  async function act({ call, args, actionHash, keys, picked, sign, verify, report }) {
    if (inCharge) {
      const { guardianNonce } = await loadCampaign(id);
      const digest = computeGuardianDigest({ vaultAddress: VAULT, campaignId: id, nonce: guardianNonce, actionHash });
      const sigs = await signPair(keys, picked, digest, sign);
      let hash = "";
      try {
        await send({ contract: "vault", call, args: [id, ...args, sigs], wallet, onHash: (h) => report({ hash: (hash = h) }) });
      } catch (err) {
        report({ hash, error: friendlyError(err) });
        return false;
      }
      await pool.reload();
      return { hash };
    }
    const msg = getBytes(computeGuardianDigest({ vaultAddress: VAULT, campaignId: 1, nonce: 0, actionHash }));
    const checks = await Promise.all(
      picked.map(async (i) => verify(keys[i].publicKey, msg, (await sign(msg, keys[i].secretKey)).signature))
    );
    if (!checks.every((c) => c.valid)) throw new SendError("", t("X Layer refused one of the signatures."));
    return {
      note: t("X Layer accepted {count} signatures in {ms} ms.", {
        count: checks.length,
        ms: Math.max(...checks.map((c) => c.latencyMs)),
      }),
    };
  }

  const shopAddress = readAddress(shop);
  const typed = job === "cancel" ? lost.trim() : shop.trim();
  const target = job === "cancel" ? (isHexString(lost.trim(), 32) ? lost.trim() : "") : shopAddress === ZeroAddress ? "" : shopAddress;

  async function runJob() {
    setBusy("daily");
    setDaily(null);
    await nextPaint();
    try {
      const result = await act({
        ...guardianAction(job, inCharge ? target : job === "cancel" ? ZeroHash : SAMPLE_SHOP),
        keys: quorum.ml,
        picked: dailyPicked,
        sign: signMLDSA65,
        verify: (pk, msg, sig) => verifyMLDSA65OnChain(pk, sig, msg),
        report: setDaily,
      });
      if (result) setDaily({ ...result, done: t(JOBS[job].done) });
    } catch (err) {
      setDaily({ error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function toggleFreeze() {
    setBusy("cold");
    setCold(null);
    const next = !frozen;
    try {
      const result = await act({
        ...guardianAction(next ? "freeze" : "reopen"),
        keys: quorum.slh,
        picked: coldPicked,
        sign: signSLHAsync,
        verify: verifySLHDSAOnChain,
        report: setCold,
      });
      if (!result) return;
      if (!inCharge) setPracticeFrozen(next);
      setCold({ ...result, done: next ? t("Pool frozen") : t("Pool reopened") });
    } catch (err) {
      setCold({ error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  const needDaily = 2 - dailyPicked.length;
  const needCold = 2 - coldPicked.length;
  const need = (n) => (n === 1 ? t("Pick 1 more guardian") : t("Pick 2 more guardians"));
  const locked = !quorum || !!busy;
  const mustConnect = inCharge && !wallet;

  return (
    <div className="page">
      <PageHead
        title={t("Guardians")}
        action={
          !real && (
            <Button small icon={RefreshCw} disabled={locked} onClick={createKeys}>
              {t("New keys")}
            </Button>
          )
        }
      >
        {t("Two kinds of key protect each pool. Breaking one doesn't break the other.")}
      </PageHead>

      {LIVE && (
        <section className="panel open-keys">
          <Field label={t("Campaign number")} error={pool.error ? friendlyError(pool.error) : ""}>
            <input className="input" inputMode="numeric" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} />
          </Field>
          <div>
            <strong>{real ? campaign.title : t("Manage a real campaign")}</strong>
            <p>
              {inCharge
                ? t("Your keys match. Actions below are sent to X Layer from your wallet.")
                : inTeam
                  ? t("Three people guard this campaign. Any two of them can act.")
                  : t("Open the key file you saved in the studio. Until then, this page is for practice.")}
            </p>
          </div>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={handleFile} />
          {mustConnect ? (
            <Button variant="primary" onClick={onConnectWallet}>
              {t("Connect a wallet")}
            </Button>
          ) : (
            <Button icon={FolderOpen} onClick={() => fileRef.current?.click()}>
              {t("Open key file")}
            </Button>
          )}
        </section>
      )}

      <div className={`pool-state ${frozen ? "is-frozen" : ""}`} role="status">
        {frozen ? <Lock size={28} /> : <LockOpen size={28} />}
        <div>
          <strong>
            {real
              ? frozen
                ? t("Campaign {number} is frozen", { number: id })
                : t("Campaign {number} is open", { number: id })
              : frozen
                ? t("Demo pool is frozen")
                : t("Demo pool is open")}
          </strong>
          <p>{frozen ? t("Claims and payments are stopped until two cold keys reopen it.") : t("Claims and payments are going through.")}</p>
        </div>
      </div>

      {setupError && (
        <Notice tone="bad" title={t("The keys weren't created")}>
          {setupError}
        </Notice>
      )}

      {!inTeam && (
        <div className="split">
          <section className="panel tier tier-green">
            <h2>{t("Everyday keys")}</h2>
            <p className="panel-lead">{t("Approve or remove shops, and cancel lost vouchers.")}</p>
            <KeyPicker
              keys={quorum?.ml}
              names={DAILY_NAMES}
              tone="green"
              picked={dailyPicked}
              onToggle={toggle(setDailyPicked)}
              disabled={!!busy}
            />
            <Segmented
              label={t("What to do")}
              value={job}
              onChange={(next) => {
                setJob(next);
                setDaily(null);
              }}
              options={Object.entries(JOBS).map(([value, { label }]) => ({ value, label: t(label) }))}
            />
            {inCharge && job === "cancel" && (
              <Field
                label={t("Voucher number")}
                hint={t("The holder can copy it on the claim page. What's left goes back to the pool.")}
                error={typed && !target ? t("That isn't a voucher number. It starts with 0x and has 64 more characters.") : ""}
              >
                <input className="input code" placeholder="0x…" spellCheck="false" value={lost} onChange={(e) => setLost(e.target.value)} />
              </Field>
            )}
            {inCharge && job !== "cancel" && (
              <Field label={t("Shop address")} error={typed && !target ? t("That isn't a valid address.") : ""}>
                <input className="input code" placeholder="0x…" spellCheck="false" value={shop} onChange={(e) => setShop(e.target.value)} />
              </Field>
            )}
            <Button
              variant={job === "approve" ? "primary" : "danger"}
              className="btn-block"
              icon={JOBS[job].icon}
              busy={busy === "daily"}
              disabled={locked || needDaily > 0 || mustConnect || (inCharge && !target)}
              onClick={runJob}
            >
              {busy === "daily" ? t("Checking with X Layer") : needDaily > 0 ? need(needDaily) : t(JOBS[job].label)}
            </Button>
            <TxNotice status={daily} failTitle={t(JOBS[job].fail)}>
              {daily?.note && <p>{daily.note}</p>}
            </TxNotice>
            <p className="spec">{t("ML-DSA-65, 9,006 gas for each check")}</p>
          </section>

          <section className="panel tier tier-blue">
            <h2>{t("Cold keys")}</h2>
            <p className="panel-lead">{t("Freeze the pool in an emergency, and reopen it afterwards.")}</p>
            <KeyPicker
              keys={quorum?.slh}
              names={COLD_NAMES}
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
              disabled={locked || needCold > 0 || mustConnect}
              onClick={toggleFreeze}
            >
              {busy === "cold"
                ? t("Signing, this takes a few seconds")
                : needCold > 0
                  ? need(needCold)
                  : frozen
                    ? t("Reopen the pool")
                    : t("Freeze the pool")}
            </Button>
            <TxNotice status={cold} failTitle={t("Nothing changed")}>
              {cold?.note && <p>{cold.note}</p>}
            </TxNotice>
            <p className="spec">{t("SLH-DSA-SHA2-128s, 30,000 gas for each check")}</p>
          </section>
        </div>
      )}

      {LIVE && (
        <TeamApproval
          campaignId={id}
          myKeys={myKeys}
          setMyKeys={setMyKeys}
          allKeys={guardianKeys}
          onOpenFile={() => fileRef.current?.click()}
          wallet={wallet}
          onConnectWallet={onConnectWallet}
          onSent={pool.reload}
        />
      )}
    </div>
  );
}
