import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, FolderOpen, KeyRound, PenLine, Send, X } from "lucide-react";
import { signMLDSA65 } from "../lib/pq.js";
import { signSLHAsync } from "../lib/slhAsync.js";
import { createMyKeys, exportGuardianKeys, guardianCode, pairOf, readGuardianCode } from "../lib/guardianKeys.js";
import { approvalText, askDigest, askLink, guardianAction, readApproval, readAsk } from "../lib/guardianActions.js";
import { loadCampaign, send } from "../lib/live.js";
import { download } from "../lib/download.js";
import { shortAddr } from "../lib/xlayer.js";
import { useLive } from "../lib/useLive.js";
import { k, t } from "../lib/i18n.js";
import { Button, CopyButton, Field, Notice, SectionHead, Tag, TxNotice, friendlyError, nextPaint } from "./ui.jsx";

const JOBS = [
  { value: "approve", label: k("Approve a shop"), field: k("Shop address") },
  { value: "remove", label: k("Remove a shop"), field: k("Shop address") },
  { value: "cancel", label: k("Cancel a voucher"), field: k("Voucher number") },
  { value: "freeze", label: k("Freeze the campaign") },
  { value: "reopen", label: k("Reopen the campaign") },
  { value: "replace", label: k("Replace the everyday keys"), field: k("Three new guardian codes, one per line") },
];

/** Turns what someone typed into the form an action takes. */
function targetOf(job, typed) {
  if (job !== "replace") return typed.trim();
  return typed
    .split(/\s+/)
    .filter(Boolean)
    .map((code) => readGuardianCode(code)?.ml || "")
    .join(",");
}

const allowedFor = (campaign, tier) => (tier === "ml" ? campaign.mlDsaGuardians : campaign.slhDsaColdGuardians);

/** Lets guardians on different devices approve the same action, each with a key only they hold. */
export default function TeamApproval({ campaignId, myKeys, setMyKeys, allKeys, onOpenFile, wallet, onConnectWallet, onSent }) {
  const [ask, setAsk] = useState(() => readAsk(window.location.href));
  const [job, setJob] = useState("approve");
  const [typed, setTyped] = useState("");
  const [approvals, setApprovals] = useState([]);
  const [pasted, setPasted] = useState("");
  const [pasteError, setPasteError] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState(null);
  const [saved, setSaved] = useState(false);
  const askRef = useRef(null);
  const approvalFile = useRef(null);
  const invited = useRef(Boolean(ask));

  useEffect(() => {
    const onHash = () => {
      const next = readAsk(window.location.href);
      if (next) open(next, true);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (invited.current) askRef.current?.scrollIntoView({ block: "start" });
  }, []);

  const about = useLive(async () => (ask ? loadCampaign(ask.campaignId) : null), [ask?.campaignId, ask?.nonce, ask?.actionHash]);
  const campaign = about.data;
  const stale = Boolean(campaign && ask && String(campaign.guardianNonce) !== ask.nonce);
  const digest = useMemo(() => (ask ? askDigest(ask) : ""), [ask]);

  /** Keys open in this browser that may sign what's being asked and haven't yet. */
  const usable =
    ask && campaign
      ? [...(myKeys?.[ask.tier] ?? []), ...(allKeys?.[ask.tier] ?? [])].filter(
          (key) => allowedFor(campaign, ask.tier).includes(key.fingerprint) && !approvals.some((a) => a.fingerprint === key.fingerprint)
        )
      : [];
  const draft = guardianAction(job, targetOf(job, typed));
  const jobInfo = JOBS.find((entry) => entry.value === job);

  function open(next, fromLink = false) {
    invited.current = fromLink;
    setAsk(next);
    setApprovals([]);
    setPasted("");
    setPasteError("");
    setError("");
    setStatus(null);
  }

  function close() {
    open(null);
    if (window.location.hash) window.history.replaceState(null, "", "/?tab=guardians");
  }

  async function handleCreate() {
    setBusy("keys");
    setError("");
    await nextPaint();
    try {
      setMyKeys(await createMyKeys());
      setSaved(false);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy("");
    }
  }

  function handleSave() {
    download(exportGuardianKeys(myKeys), "application/json", `sigilpay-my-guardian-keys-${myKeys.ml[0].fingerprint.slice(2, 10)}.json`);
    setSaved(true);
  }

  async function handleAsk(e) {
    e.preventDefault();
    setBusy("ask");
    setError("");
    try {
      const { guardianNonce } = await loadCampaign(campaignId);
      open({ campaignId, nonce: String(guardianNonce), ...draft });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy("");
    }
  }

  async function handleSign() {
    setBusy("sign");
    setError("");
    await nextPaint();
    try {
      const made = [];
      for (const key of usable.slice(0, 2 - approvals.length)) {
        const { signatureHex } = await (ask.tier === "ml" ? signMLDSA65 : signSLHAsync)(digest, key.secretKey);
        made.push({ publicKeyHex: key.publicKeyHex, signatureHex, fingerprint: key.fingerprint, mine: true });
      }
      setApprovals((prev) => [...prev, ...made]);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy("");
    }
  }

  function handlePaste(text) {
    setPasted(text);
    setPasteError("");
    if (!text.trim()) return;
    try {
      const found = readApproval(text, ask, allowedFor(campaign, ask.tier));
      if (approvals.some((a) => a.fingerprint === found.fingerprint)) throw new Error(t("You already have that guardian's approval."));
      setApprovals((prev) => [...prev, found].slice(0, 2));
      setPasted("");
    } catch (err) {
      setPasteError(err.message);
    }
  }

  async function handleSend() {
    setBusy("send");
    let hash = "";
    try {
      await send({
        contract: "vault",
        call: ask.call,
        args: [ask.campaignId, ...ask.args, pairOf(approvals)],
        wallet,
        onHash: (h) => setStatus({ hash: (hash = h) }),
      });
      setStatus({ hash, done: t("Done. Both guardians' signatures were accepted.") });
      onSent();
    } catch (err) {
      setStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  const mine = approvals.find((a) => a.mine);
  const ready = approvals.length === 2;

  return (
    <section className="section" ref={askRef}>
      <SectionHead title={t("Approve with other guardians")}>
        {t("Each guardian signs on their own device. Two approvals are enough, and no key ever leaves the person who holds it.")}
      </SectionHead>

      <div className="split">
        <div className="panel">
          <h2>{t("Your guardian keys")}</h2>
          {myKeys ? (
            <>
              <p className="panel-lead">{t("Send this code to whoever is creating the campaign. It doesn't give anything away.")}</p>
              <p className="link-box hash">{guardianCode(myKeys)}</p>
              <div className="actions">
                <CopyButton text={guardianCode(myKeys)} label={t("Copy my code")} />
                <Button small icon={Download} onClick={handleSave}>
                  {saved ? t("Save the key file again") : t("Save the key file")}
                </Button>
              </div>
              <p className="care-note">{t("Keep the file safe and to yourself. You need it each time you approve something.")}</p>
            </>
          ) : (
            <>
              <p className="panel-lead">{t("One everyday key and one cold key, both made in this browser.")}</p>
              <div className="actions">
                <Button icon={KeyRound} busy={busy === "keys"} disabled={!!busy} onClick={handleCreate}>
                  {busy === "keys" ? t("Creating keys") : t("Create my keys")}
                </Button>
                <Button icon={FolderOpen} disabled={!!busy} onClick={onOpenFile}>
                  {t("Open key file")}
                </Button>
              </div>
            </>
          )}
        </div>

        <div className="panel">
          {ask ? (
            <>
              <div className="bill-card-top">
                <h2>{invited.current ? t("You've been asked to approve") : t("Collect two approvals")}</h2>
                <button type="button" className="icon-btn" aria-label={t("Close this request")} onClick={close}>
                  <X size={20} />
                </button>
              </div>
              <p className="ask-text">{ask.text}</p>
              <p className="care-note">
                {campaign ? `${campaign.title} · ${t("No. {number}", { number: ask.campaignId })}` : t("No. {number}", { number: ask.campaignId })}
              </p>
              {about.error && <Notice tone="bad" title={friendlyError(about.error)} />}
              {stale && !status?.done && (
                <Notice tone="bad" title={t("This request is out of date")}>
                  {t("It was already approved, or the guardians have done something else since.")}
                </Notice>
              )}
              {campaign && !stale && !status?.done && (
                <>
                  <ul className="approvals">
                    {[0, 1].map((i) => (
                      <li key={i} className={approvals[i] ? "is-on" : ""}>
                        <span className="guardian-check">{approvals[i] && <Check size={14} />}</span>
                        {approvals[i] ? (
                          <span>{approvals[i].mine ? t("Signed here") : t("Signed by guardian {key}", { key: shortAddr(approvals[i].fingerprint) })}</span>
                        ) : (
                          <span>{t("Waiting for a guardian")}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                  {!ready && (
                    <Button variant="primary" icon={PenLine} busy={busy === "sign"} disabled={!!busy || usable.length === 0} onClick={handleSign}>
                      {busy === "sign" ? t("Signing, this takes a few seconds") : t("Approve with my key")}
                    </Button>
                  )}
                  {!ready && !mine && usable.length === 0 && <p className="care-note">{t("Open a key file that belongs to this campaign to approve it.")}</p>}
                  {mine && !ready && (
                    <Notice title={invited.current ? t("Send your approval back") : t("Ask another guardian")}>
                      <p>
                        {invited.current
                          ? t("Copy it and send it to the person who asked you. It only works for this one action.")
                          : t("Send them the link. They send back an approval to paste below.")}
                      </p>
                      <div className="actions">
                        {!invited.current && <CopyButton text={askLink(window.location.origin, ask)} label={t("Copy the approval link")} />}
                        <CopyButton text={approvalText(ask, mine, mine.signatureHex)} label={t("Copy my approval")} />
                        {invited.current && (
                          <Button
                            small
                            icon={Download}
                            onClick={() => download(approvalText(ask, mine, mine.signatureHex), "text/plain", `sigilpay-approval-campaign-${ask.campaignId}.txt`)}
                          >
                            {t("Save it as a file")}
                          </Button>
                        )}
                      </div>
                    </Notice>
                  )}
                  {!ready && (
                    <Field label={t("Another guardian's approval")} error={pasteError}>
                      <textarea
                        className="input code"
                        rows={2}
                        placeholder="SIGILPAY-APPROVAL.…"
                        spellCheck="false"
                        value={pasted}
                        onChange={(e) => handlePaste(e.target.value)}
                      />
                    </Field>
                  )}
                  {!ready && (
                    <div className="actions">
                      <input
                        ref={approvalFile}
                        type="file"
                        accept="text/plain"
                        hidden
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) handlePaste(await file.text());
                        }}
                      />
                      <Button small icon={FolderOpen} onClick={() => approvalFile.current?.click()}>
                        {t("Open an approval file")}
                      </Button>
                    </div>
                  )}
                  {ready &&
                    (wallet ? (
                      <Button variant="primary" icon={Send} busy={busy === "send"} disabled={!!busy} onClick={handleSend}>
                        {t("Send it to X Layer")}
                      </Button>
                    ) : (
                      <Button variant="primary" onClick={onConnectWallet}>
                        {t("Connect a wallet to send it")}
                      </Button>
                    ))}
                </>
              )}
              <TxNotice status={status} failTitle={t("Nothing changed")} />
            </>
          ) : (
            <form onSubmit={handleAsk}>
              <div className="panel-title">
                <h2>{t("Ask for an approval")}</h2>
                <Tag>{t("No. {number}", { number: campaignId || "–" })}</Tag>
              </div>
              <Field label={t("What to do")}>
                <select
                  className="input"
                  value={job}
                  onChange={(e) => {
                    setJob(e.target.value);
                    setTyped("");
                  }}
                >
                  {JOBS.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {t(entry.label)}
                    </option>
                  ))}
                </select>
              </Field>
              {jobInfo.field && (
                <Field label={t(jobInfo.field)} error={typed.trim() && !draft ? t("That doesn't look right. Check it and try again.") : ""}>
                  {job === "replace" ? (
                    <textarea className="input code" rows={3} placeholder="SIGIL-…" spellCheck="false" value={typed} onChange={(e) => setTyped(e.target.value)} />
                  ) : (
                    <input className="input code" placeholder="0x…" spellCheck="false" value={typed} onChange={(e) => setTyped(e.target.value)} />
                  )}
                </Field>
              )}
              <Button type="submit" busy={busy === "ask"} disabled={!!busy || !draft || !/^\d{1,18}$/.test(campaignId)}>
                {t("Start the request")}
              </Button>
            </form>
          )}
          {error && <Notice tone="bad" title={error} />}
        </div>
      </div>
    </section>
  );
}
