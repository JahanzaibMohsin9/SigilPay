import React, { useEffect, useRef, useState } from "react";
import { Download, RefreshCw, ShieldCheck, Ticket, Upload } from "lucide-react";
import { getBytes } from "ethers";
import { signMLDSA65, exportIdentityBackup, readIdentityBackup, rotateBrowserIdentity, storeIdentity } from "../lib/pq.js";
import { DEPLOYED, verifyMLDSA65OnChain, toXkoAddress } from "../lib/xlayer.js";
import { computeSbtMintDigest, computeClaimDigest, computeOpenDropNullifier, computeVoucherId } from "../lib/contracts.js";
import { computeNullifier } from "../lib/merkle.js";
import { buildSigilPassSvg, parseClaimUrlParams } from "../lib/sbtSvg.js";
import { LIVE, amountText, browserAddress, loadCampaign, loadPass, loadVoucher, read, send } from "../lib/live.js";
import { useLive } from "../lib/useLive.js";
import { download } from "../lib/download.js";
import { getLang, t } from "../lib/i18n.js";
import PassCare from "./PassCare.jsx";
import QuickSpend from "./QuickSpend.jsx";
import ShareDrop from "./ShareDrop.jsx";
import SpendingPasses from "./SpendingPasses.jsx";
import {
  Button,
  CopyButton,
  Field,
  Hash,
  Notice,
  PageHead,
  Sigil,
  Stamp,
  TxNotice,
  Voucher,
  friendlyError,
  nextPaint,
  pause,
  shortHash,
  useToast,
} from "./ui.jsx";

const DEMO_VAULT = "0x0000000000000000000000000000000000005161";
const DEMO_SBT = "0x0000000000000000000000000000000000005B71";

export const dateText = (unix) =>
  new Date(unix * 1000).toLocaleDateString(getLang() === "zh" ? "zh-CN" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const linkInUrl = () => parseClaimUrlParams(window.location.search, window.location.hash);

export default function ClaimAndSBT({ identity, setIdentity, wallet, onConnectWallet }) {
  const toast = useToast();
  const [link, setLink] = useState(linkInUrl);
  const [campaignId, setCampaignId] = useState(link.campaign || String(DEPLOYED.demoCampaignId || 1));
  const [accessCode, setAccessCode] = useState(link.code || "XLAYERPQ");
  const [claimStatus, setClaimStatus] = useState(null);
  const [sbtStatus, setSbtStatus] = useState(null);
  const [demoCount, setDemoCount] = useState(1);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [incoming, setIncoming] = useState(null);
  const [busy, setBusy] = useState("");
  const [counted, setCounted] = useState(0);
  const fileInputRef = useRef(null);

  const id = campaignId.trim();
  const campaignOk = /^\d{1,18}$/.test(id);
  const fingerprint = identity.fingerprint;

  // Opening a second claim link in this tab only changes the part after the #.
  useEffect(() => {
    const onHash = () => {
      const next = linkInUrl();
      if (!next.campaign) return;
      setLink(next);
      setCampaignId(next.campaign);
      setAccessCode(next.code);
      setClaimStatus(null);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const pool = useLive(async () => {
    if (!campaignOk) return null;
    const [campaign, voucher] = await Promise.all([loadCampaign(id), loadVoucher(id, fingerprint)]);
    const taken =
      !campaign.isPrivate &&
      (await read.vault.nullifierUsed(id, computeOpenDropNullifier(id, campaign.round, fingerprint)));
    return { campaign, voucher, taken };
  }, [id, fingerprint]);
  const code = accessCode.trim();
  const isPrivate = Boolean(pool.data?.campaign.isPrivate);
  // On a private list each code works once, whoever uses it.
  const codeUsed = useLive(
    async () => isPrivate && Boolean(code) && (await read.vault.nullifierUsed(id, computeNullifier(id, code))),
    [id, isPrivate, code]
  );
  const mine = useLive(async () => {
    const pass = await loadPass(fingerprint);
    return pass ? { pass } : { pass: null, nextId: (await read.sbt.totalSupply()) + 1n };
  }, [fingerprint]);

  const campaign = pool.data?.campaign;
  const voucher = pool.data?.voucher;
  const pass = mine.data?.pass;
  const activeAddress = wallet?.address || browserAddress(fingerprint);
  const xkoAddr = toXkoAddress(pass?.owner || activeAddress);

  const svgMarkup = buildSigilPassSvg({
    tokenId: String(pass?.tokenId ?? mine.data?.nextId ?? 1),
    tierLabel: pass?.tier || "Citizen",
    mlDsaKeyHash: fingerprint,
    address: pass?.owner || activeAddress,
    verifiedTxCount: LIVE ? (pass?.txCount ?? 0) : demoCount,
  });

  function reload() {
    pool.reload();
    codeUsed.reload();
    mine.reload();
  }

  /** After a payment, waits for the pass to show it. A node can be a block or two behind. */
  async function handlePaid() {
    const before = pass?.txCount;
    pool.reload();
    for (let i = 0; i < 6; i++) {
      const after = (await mine.reload())?.pass?.txCount;
      if (before === undefined || after === undefined) return null;
      if (after > before) {
        setCounted(after);
        return { before, after };
      }
      await pause(1200);
    }
    return null;
  }

  function resetProofs() {
    setClaimStatus(null);
    setSbtStatus(null);
  }

  function handleBackup() {
    download(exportIdentityBackup(identity), "application/json", `sigilpay-mldsa65-${fingerprint.slice(2, 10)}.json`);
    toast(t("Key saved. The file isn't encrypted, so keep it somewhere private."));
  }

  async function handleImportFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    try {
      const restored = readIdentityBackup(await file.text());
      if (restored.fingerprint === fingerprint) toast(t("That's the key this browser already uses."));
      else setIncoming(restored);
    } catch {
      toast(t("That file couldn't be used. Choose a SigilPay key file."), "bad");
    }
  }

  function handleRestore() {
    setIdentity(storeIdentity(incoming));
    resetProofs();
    setIncoming(null);
    toast(t("Key {key} restored.", { key: shortHash(incoming.fingerprint) }));
  }

  function handleRotate() {
    setIdentity(rotateBrowserIdentity());
    resetProofs();
    setConfirmRotate(false);
    toast(t("New key created. Your pattern has changed with it."));
  }

  async function handleMintSBT() {
    setBusy("mint");
    setSbtStatus(null);
    await nextPaint();
    let hash = "";
    try {
      const digest = computeSbtMintDigest({
        sbtAddress: DEPLOYED.sbtAddress || DEMO_SBT,
        recipient: activeAddress,
        mlDsaKeyHash: fingerprint,
      });
      const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);
      if (LIVE) {
        await send({
          contract: "sbt",
          call: "mintWithProof",
          args: [activeAddress, identity.publicKeyHex, signatureHex],
          wallet,
          onHash: (h) => setSbtStatus({ hash: (hash = h) }),
        });
        setSbtStatus({ hash, done: t("SigilPass minted on X Layer") });
        reload();
      } else {
        const check = await verifyMLDSA65OnChain(identity.publicKey, signature, getBytes(digest));
        if (!check.valid) throw new Error(t("X Layer refused the signature."));
        setDemoCount((c) => c + 1);
        setSbtStatus({
          done: t("X Layer accepted your proof"),
          note: t(
            "Checked on mainnet in {ms} ms. Nothing was minted, because this demo isn't connected to a deployed contract.",
            { ms: check.latencyMs }
          ),
        });
      }
    } catch (err) {
      setSbtStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function handleClaimVoucher(e) {
    e.preventDefault();
    setBusy("claim");
    setClaimStatus(null);
    await nextPaint();
    let hash = "";
    try {
      // Read again here, so a round that opened a moment ago is the one that gets signed.
      const target = LIVE ? await loadCampaign(id) : { round: 1, isPrivate: false };
      const nullifier = target.isPrivate
        ? computeNullifier(id, code)
        : computeOpenDropNullifier(id, target.round, fingerprint);
      const digest = computeClaimDigest({
        vaultAddress: DEPLOYED.vaultAddress || DEMO_VAULT,
        campaignId: id,
        round: target.round,
        nullifier,
        mlDsaKeyHash: fingerprint,
        owner: activeAddress,
      });
      const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);
      const result = { voucherId: computeVoucherId(id, fingerprint), nullifier, campaign: id };

      if (LIVE) {
        await send({
          contract: "vault",
          call: "claimVoucher",
          args: [
            id,
            nullifier,
            target.isPrivate ? link.proof : [],
            target.isPrivate ? "" : code,
            activeAddress,
            identity.publicKeyHex,
            signatureHex,
          ],
          wallet,
          onHash: (h) => setClaimStatus({ hash: (hash = h) }),
        });
        setClaimStatus({ ...result, hash, done: t("Voucher claimed on X Layer") });
        reload();
      } else {
        const check = await verifyMLDSA65OnChain(identity.publicKey, signature, getBytes(digest));
        if (!check.valid) throw new Error(t("X Layer refused the signature."));
        setDemoCount((c) => c + 1);
        setClaimStatus({
          ...result,
          done: t("X Layer accepted your signature"),
          note: t(
            "Checked on mainnet in {ms} ms. No transaction was sent, because this demo isn't connected to a deployed vault.",
            { ms: check.latencyMs }
          ),
        });
      }
    } catch (err) {
      setClaimStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  const justClaimed = Boolean(claimStatus?.done);
  const held = LIVE ? Boolean(voucher?.active) : justClaimed;
  const voucherId = held ? voucher?.voucherId || claimStatus?.voucherId : "";
  const taken = pool.data?.taken || codeUsed.data;
  // Why nobody can claim here any more. A frozen campaign has its own notice below.
  const over = !campaign
    ? ""
    : campaign.expiresAt <= Date.now() / 1000
      ? t("This campaign has ended.")
      : campaign.vouchersLeft < 1
        ? t("Every voucher in this campaign has been claimed.")
        : "";
  const problem = LIVE && campaignOk && pool.error ? friendlyError(pool.error) : "";

  const rows = LIVE
    ? [
        [t("Held by key"), <Hash key="k" value={fingerprint} head={8} tail={4} />],
        [t("Ends"), campaign ? dateText(campaign.expiresAt) : "…"],
        [t("Vouchers left"), campaign ? campaign.vouchersLeft.toLocaleString("en-US") : "…"],
      ]
    : [
        [t("Held by key"), <Hash key="k" value={fingerprint} head={8} tail={4} />],
        [
          t("One-time code"),
          justClaimed ? <Hash key="n" value={claimStatus.nullifier} head={8} tail={4} /> : t("Made when you claim"),
        ],
      ];

  return (
    <div className="page">
      <PageHead title={t("Claim a voucher")}>
        {LIVE
          ? t("Your browser signs the claim and SigilPay pays the gas. You don't need a wallet.")
          : t("Your browser holds the key and signs the claim. You don't need a wallet to try it.")}
      </PageHead>

      <div className="split">
        <section className="panel">
          <h2>{t("Voucher details")}</h2>
          <form onSubmit={handleClaimVoucher}>
            <div className="form-row">
              <Field label={t("Campaign number")} error={campaignOk ? problem : t("Use a whole number, such as 1.")}>
                <input className="input" inputMode="numeric" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} />
              </Field>
              <Field label={t("Access code")} hint={t("Filled in for you by a drop link.")}>
                <input
                  className="input code"
                  autoCapitalize="none"
                  spellCheck="false"
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value)}
                />
              </Field>
            </div>
            <div className="actions">
              <Button
                type="submit"
                variant="primary"
                icon={Ticket}
                busy={busy === "claim"}
                disabled={!!busy || !campaignOk || (LIVE && (!campaign || campaign.frozen || taken || !!over))}
              >
                {busy === "claim" ? t("Checking with X Layer") : taken ? t("Already claimed") : t("Sign and claim")}
              </Button>
              {!wallet && <Button onClick={onConnectWallet}>{t("Connect a wallet")}</Button>}
            </div>
            {over && !held && !taken && <p className="care-note">{over}</p>}
          </form>

          <TxNotice status={claimStatus} failTitle={t("The claim didn't go through")}>
            {claimStatus?.note && <p>{claimStatus.note}</p>}
          </TxNotice>
          {held && campaign?.openMerchants && id === String(DEPLOYED.demoCampaignId) && (
            <QuickSpend
              key={voucherId}
              identity={identity}
              campaign={campaign}
              voucher={voucher}
              onPaid={handlePaid}
            />
          )}
          {held && campaign && id === String(DEPLOYED.demoCampaignId) && LIVE && <ShareDrop campaign={campaign} />}

          <div className={`claim-voucher ${held ? "" : "is-draft"}`}>
            <Voucher
              kind={campaign?.title || t("Campaign voucher")}
              serial={held ? shortHash(voucherId, 8, 4) : t("Not claimed yet")}
              value={
                campaign
                  ? amountText(held ? voucher.balance : campaign.voucherAmount, campaign.decimals)
                  : t("No. {number}", { number: campaignOk ? id : "?" })
              }
              unit={campaign?.symbol}
              rows={rows}
              hash={voucherId}
              sigilLabel={t("Pattern drawn from this voucher's number")}
              stamp={held && <Stamp>{t("Verified")}</Stamp>}
            />
          </div>
          {held && (
            <div className="actions">
              <CopyButton text={voucherId} label={t("Copy voucher number")} />
            </div>
          )}
          {campaign?.frozen && !claimStatus && (
            <Notice tone="bad" title={t("This campaign is frozen")}>
              {t("Its cold guardians have stopped claims and payments.")}
            </Notice>
          )}
        </section>

        <section className="panel">
          <h2>{t("Your SigilPass")}</h2>
          <p className="panel-lead">
            {t("An ID tied to your key. It can't be sold or transferred, and the artwork is stored onchain.")}
          </p>
          <img
            key={counted}
            className={`pass-art ${counted ? "pass-counted" : ""}`}
            src={`data:image/svg+xml;utf8,${encodeURIComponent(svgMarkup)}`}
            alt={t("SigilPass for key {key}", { key: shortHash(fingerprint) })}
          />
          <div className="actions">
            {pass ? (
              <Button variant="primary" icon={ShieldCheck} disabled>
                {t("Minted, No. {number}", { number: String(pass.tokenId) })}
              </Button>
            ) : (
              <Button
                variant="primary"
                icon={ShieldCheck}
                busy={busy === "mint"}
                disabled={!!busy || (LIVE && !mine.data)}
                onClick={handleMintSBT}
              >
                {busy === "mint" ? t("Checking with X Layer") : t("Prove and mint")}
              </Button>
            )}
            <Button
              icon={Download}
              onClick={() => download(svgMarkup, "image/svg+xml", `sigilpass-sbt-${fingerprint.slice(2, 10)}.svg`)}
            >
              {t("Save image")}
            </Button>
          </div>
          <TxNotice status={sbtStatus} failTitle={t("The pass wasn't minted")}>
            {sbtStatus?.note && <p>{sbtStatus.note}</p>}
          </TxNotice>

          <div className="key-row">
            <Sigil hash={fingerprint} size={56} label={t("Pattern drawn from your key")} />
            <div>
              <strong>{t("Your key")}</strong>
              <Hash value={fingerprint} head={12} tail={6} />
            </div>
          </div>
          <div className="key-address">
            <div>
              <span>{wallet || pass ? t("X Layer address") : t("Address made from your key")}</span>
              <span className="hash hash-full">{xkoAddr}</span>
            </div>
            <CopyButton text={xkoAddr} />
          </div>
          <input ref={fileInputRef} type="file" accept="application/json" hidden onChange={handleImportFile} />
          {identity.kept === false && (
            <Notice tone="bad" title={t("This browser won't keep your key")}>
              {t("It's gone when you close this page. Back it up now, before you claim anything.")}
            </Notice>
          )}
          {incoming ? (
            <div className="confirm" role="alertdialog" aria-label={t("Restore key")}>
              <p>
                {t("Use key {key} from that file? It replaces the one in this browser. Without a backup, you lose access to anything the current one holds.", {
                  key: shortHash(incoming.fingerprint),
                })}
              </p>
              <div className="actions">
                <Button small variant="danger" onClick={handleRestore}>
                  {t("Replace key")}
                </Button>
                <Button small autoFocus onClick={() => setIncoming(null)}>
                  {t("Keep current key")}
                </Button>
              </div>
            </div>
          ) : confirmRotate ? (
            <div className="confirm" role="alertdialog" aria-label={t("Replace your key")}>
              <p>{t("Replace your key? Without a backup, you lose access to anything the current one holds.")}</p>
              <div className="actions">
                <Button small variant="danger" onClick={handleRotate}>
                  {t("Replace key")}
                </Button>
                <Button small autoFocus onClick={() => setConfirmRotate(false)}>
                  {t("Keep current key")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="actions">
              <Button small icon={Download} onClick={handleBackup}>
                {t("Back up key")}
              </Button>
              <Button small icon={Upload} onClick={() => fileInputRef.current?.click()}>
                {t("Restore key")}
              </Button>
              <Button small icon={RefreshCw} onClick={() => setConfirmRotate(true)}>
                {t("New key")}
              </Button>
            </div>
          )}
        </section>
      </div>

      <PassCare
        identity={identity}
        setIdentity={setIdentity}
        wallet={wallet}
        onConnectWallet={onConnectWallet}
        pass={pass}
        onChanged={reload}
      />
      <SpendingPasses
        identity={identity}
        wallet={wallet}
        onConnectWallet={onConnectWallet}
        campaign={campaign}
        voucher={voucher}
        onChanged={reload}
      />
    </div>
  );
}
