import React, { useEffect, useState } from "react";
import { Download, Link2, LifeBuoy, Undo2, WalletCards, Printer, ScrollText } from "lucide-react";
import { ZeroHash, getBytes } from "ethers";
import {
  commitPendingIdentity,
  createPendingIdentity,
  generateMLDSA65,
  pendingFingerprint,
  signMLDSA65,
} from "../lib/pq.js";
import { generateSLHAsync, signSLHAsync } from "../lib/slhAsync.js";
import { decodeRecoveryCode, encodeRecoveryCode, newRecoveryEntropy, recoverySeed } from "../lib/recovery.js";
import { computeLinkWalletDigest, computeRotateKeyDigest, computeSetRecoveryDigest } from "../lib/contracts.js";
import { DEPLOYED, readAddress, shortAddr, verifyMLDSA65OnChain, verifySLHDSAOnChain } from "../lib/xlayer.js";
import { LIVE, SendError, browserAddress, loadPass, loadPassById, loadVouchersOf, read, send, vaultVersion } from "../lib/live.js";
import { savedList, storage } from "../lib/storage.js";
import { useLive } from "../lib/useLive.js";
import { download } from "../lib/download.js";
import { t } from "../lib/i18n.js";
import { Button, Field, Hash, Notice, SectionHead, Tag, TxNotice, friendlyError, nextPaint } from "./ui.jsx";

const DEMO_SBT = "0x0000000000000000000000000000000000005B71";
const NOT_DEPLOYED = () =>
  t("Checked on mainnet. Nothing changed onchain, because this demo isn't connected to a deployed contract.");

/** Keys this browser replaced with a paper backup, so their vouchers can still be moved after a reload. */
const REPLACED_KEY = `sigilpay.replaced.${DEPLOYED.vaultAddress.toLowerCase()}`;
const replacedKeys = () => savedList(REPLACED_KEY);
/** The relayer moves this many vouchers in one transaction. */
const MOVE_BATCH = 20;

/** Wallet linking, the paper backup, and getting a pass back with it. */
export default function PassCare({ identity, setIdentity, wallet, onConnectWallet, pass, onChanged }) {
  const [busy, setBusy] = useState("");
  const [linkStatus, setLinkStatus] = useState(null);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [backup, setBackup] = useState(null);
  const [backupStatus, setBackupStatus] = useState(null);
  const [typed, setTyped] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [code, setCode] = useState("");
  const [recoverStatus, setRecoverStatus] = useState(null);

  const sbtAddress = DEPLOYED.sbtAddress || DEMO_SBT;
  const decoded = decodeRecoveryCode(code);
  const linked = Boolean(pass && wallet && pass.owner === wallet.address);
  // Without a wallet here, say who holds the pass but don't claim it's linked: after a recovery
  // the holder can still be an address made from the old key.
  const heldElsewhere = Boolean(pass && !linked && pass.owner !== browserAddress(identity.fingerprint));
  const target = readAddress(pasted);
  const hasBackup = Boolean(pass?.recoveryHash);
  const lastGroup = backup?.code.slice(-4) ?? "";
  const confirmed = typed.trim().toUpperCase() === lastGroup;

  const carries = useLive(async () => (await vaultVersion()) >= 2, []).data;
  const behind = useLive(async () => {
    if ((await vaultVersion()) < 2) return 0;
    const lists = await Promise.all(replacedKeys().map(loadVouchersOf));
    return lists.flat().filter((v) => v.balance > 0n).length;
  }, [identity.fingerprint]);
  const stranger = useLive(async () => {
    if (!wallet || (await vaultVersion()) < 2) return false;
    const held = await read.sbt.tokenOfOwner(wallet.address);
    return held !== 0n && held !== (pass?.tokenId ?? 0n);
  }, [wallet?.address, String(pass?.tokenId ?? "")]);

  // A different key means a different pass, so nothing shown here still applies.
  useEffect(() => {
    setLinkStatus(null);
    setBackup(null);
    setBackupStatus(null);
    setTyped("");
  }, [identity.fingerprint]);

  // If the page closed after a recovery was sent, finish switching to the new key.
  useEffect(() => {
    const waiting = LIVE && pendingFingerprint();
    if (!waiting) return;
    read.sbt
      .tokenOfKeyHash(waiting)
      .then((id) => {
        if (id !== 0n) setIdentity(commitPendingIdentity());
      })
      .catch(() => {});
  }, [setIdentity]);

  function handlePaste(e) {
    e.preventDefault();
    handleLink(target);
  }

  /** Moves the pass to an address. Only this browser's key signs, so the wallet needn't be here. */
  async function handleLink(newOwner) {
    setBusy("link");
    setLinkStatus(null);
    await nextPaint();
    let hash = "";
    try {
      const current = LIVE ? await loadPass(identity.fingerprint) : { tokenId: 1n, nonce: 0n };
      if (!current) throw new SendError("TokenDoesNotExist");
      const digest = computeLinkWalletDigest({
        sbtAddress,
        tokenId: current.tokenId,
        mlDsaKeyHash: identity.fingerprint,
        newOwner,
        nonce: current.nonce,
      });
      const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);
      if (LIVE) {
        await send({
          contract: "sbt",
          call: "linkWallet",
          args: [newOwner, identity.publicKeyHex, signatureHex],
          wallet,
          onHash: (h) => setLinkStatus({ hash: (hash = h) }),
        });
        setLinkStatus({ hash, done: t("Your SigilPass is in your wallet") });
        setPasting(false);
        setPasted("");
        onChanged();
      } else {
        const check = await verifyMLDSA65OnChain(identity.publicKey, signature, getBytes(digest));
        if (!check.valid) throw new Error(t("X Layer refused the signature."));
        setLinkStatus({ done: t("X Layer accepted the link request"), note: NOT_DEPLOYED() });
      }
    } catch (err) {
      setLinkStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function handleMakeBackup() {
    setBusy("make");
    setBackupStatus(null);
    setTyped("");
    try {
      const entropy = newRecoveryEntropy();
      const key = await generateSLHAsync(recoverySeed(entropy));
      setBackup({ code: encodeRecoveryCode(entropy, pass?.tokenId ?? 1n), hash: key.fingerprint });
    } catch (err) {
      setBackupStatus({ error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function handleTurnOnBackup() {
    setBusy("backup");
    setBackupStatus(null);
    await nextPaint();
    let hash = "";
    try {
      const current = LIVE ? await loadPass(identity.fingerprint) : { tokenId: 1n, nonce: 0n };
      if (!current) throw new SendError("TokenDoesNotExist");
      const digest = computeSetRecoveryDigest({
        sbtAddress,
        tokenId: current.tokenId,
        mlDsaKeyHash: identity.fingerprint,
        recoveryHash: backup.hash,
        nonce: current.nonce,
      });
      const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);
      if (LIVE) {
        await send({
          contract: "sbt",
          call: "setRecoveryKey",
          args: [backup.hash, identity.publicKeyHex, signatureHex],
          wallet,
          onHash: (h) => setBackupStatus({ hash: (hash = h) }),
        });
        setBackupStatus({ hash, done: t("Your paper backup is on") });
        setBackup(null);
        onChanged();
      } else {
        const check = await verifyMLDSA65OnChain(identity.publicKey, signature, getBytes(digest));
        if (!check.valid) throw new Error(t("X Layer refused the signature."));
        setBackupStatus({ done: t("X Layer accepted the backup request"), note: NOT_DEPLOYED() });
      }
    } catch (err) {
      setBackupStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function handleRecover(e) {
    e.preventDefault();
    setBusy("recover");
    setRecoverStatus(null);
    let hash = "";
    try {
      const paper = await generateSLHAsync(recoverySeed(decoded.entropy));
      let target = { tokenId: decoded.tokenId, nonce: 0n, keyHash: identity.fingerprint };
      if (LIVE) {
        target = await loadPassById(decoded.tokenId);
        if (!target.recoveryHash) throw new SendError("NoRecoveryKey");
        if (target.recoveryHash !== paper.fingerprint) throw new SendError("WrongRecoveryKey");
      }
      const fresh = LIVE ? createPendingIdentity() : generateMLDSA65();
      const digest = computeRotateKeyDigest({
        sbtAddress,
        tokenId: target.tokenId,
        mlDsaKeyHash: target.keyHash,
        newKeyHash: fresh.fingerprint,
        nextRecoveryHash: ZeroHash,
        nonce: target.nonce,
      });
      const mine = signMLDSA65(digest, fresh.secretKey);
      const cold = await signSLHAsync(digest, paper.secretKey);
      if (LIVE) {
        await send({
          contract: "sbt",
          call: "rotateKeyWithSLHDSA",
          args: [target.tokenId, ZeroHash, fresh.publicKeyHex, mine.signatureHex, paper.publicKeyHex, cold.signatureHex],
          wallet,
          onHash: (h) => setRecoverStatus({ hash: (hash = h) }),
        });
        storage.set(REPLACED_KEY, JSON.stringify([target.keyHash, ...replacedKeys()]));
        setIdentity(commitPendingIdentity(fresh));
        setCode("");
        setRecovering(false);
        const back = t("It now uses a new key in this browser. The old key can't be used with SigilPass again.");
        setRecoverStatus({ hash, done: t("Your SigilPass is back"), note: back });
        if ((await vaultVersion()) >= 2) {
          // The pass is safe by now. If this part fails, a button offers it again.
          const moved = await moveVouchers([target.keyHash], () => {}).catch(() => -1);
          if (moved > 0) setRecoverStatus({ hash, done: t("Your SigilPass and vouchers are back"), note: back });
          else if (moved < 0) behind.reload();
        }
        onChanged();
      } else {
        const msg = getBytes(digest);
        const checks = await Promise.all([
          verifyMLDSA65OnChain(fresh.publicKey, mine.signature, msg),
          verifySLHDSAOnChain(paper.publicKey, msg, cold.signature),
        ]);
        if (!checks.every((c) => c.valid)) throw new Error(t("X Layer refused the signature."));
        setRecoverStatus({ done: t("X Layer accepted the new key and the paper key"), note: NOT_DEPLOYED() });
      }
    } catch (err) {
      setRecoverStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  /** Brings the vouchers of a replaced key over to the key that replaced it. */
  async function moveVouchers(oldKeys, onHash) {
    let moved = 0;
    for (const oldKey of oldKeys) {
      const ids = (await loadVouchersOf(oldKey)).filter((v) => v.balance > 0n).map((v) => v.campaignId);
      for (let i = 0; i < ids.length; i += MOVE_BATCH) {
        await send({ contract: "vault", call: "recoverVouchers", args: [oldKey, ids.slice(i, i + MOVE_BATCH)], wallet, onHash });
      }
      moved += ids.length;
    }
    storage.remove(REPLACED_KEY);
    return moved;
  }

  async function handleMove() {
    setBusy("move");
    setRecoverStatus(null);
    let hash = "";
    try {
      await moveVouchers(replacedKeys(), (h) => setRecoverStatus({ hash: (hash = h) }));
      setRecoverStatus({ hash, done: t("Your vouchers are on your new key") });
      behind.reload();
      onChanged();
    } catch (err) {
      setRecoverStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  /** Gets rid of a pass that someone else put on the connected wallet. */
  async function handleReturn() {
    setBusy("return");
    setLinkStatus(null);
    let hash = "";
    try {
      await send({ contract: "sbt", call: "returnPass", args: [], wallet, onHash: (h) => setLinkStatus({ hash: (hash = h) }) });
      setLinkStatus({ hash, done: t("Sent back. Your wallet can hold your own pass now.") });
      stranger.reload();
    } catch (err) {
      setLinkStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  const needsPass = LIVE && !pass;

  return (
    <>
      <section className="panel">
        <SectionHead title={t("Look after your SigilPass")}>
          {t("Your pass follows the key in this browser. Move it to a wallet, and keep a way back in case you lose the key.")}
        </SectionHead>
        <div className="care">
          <div>
            <h3>
              {t("Link a wallet")}
              {linked && <Tag tone="green">{t("Linked")}</Tag>}
            </h3>
            <p>
              {linked || heldElsewhere
                ? t("The pass is held by {address}.", { address: shortAddr(pass.owner) })
                : t("Shows your pass in your own wallet. Your browser key still signs for it.")}
            </p>
            {!linked && (
              <div className="actions">
                {wallet ? (
                  <Button variant="primary" icon={Link2} busy={busy === "link"} disabled={!!busy || needsPass} onClick={() => handleLink(wallet.address)}>
                    {busy === "link" ? t("Linking") : t("Link to {wallet}", { wallet: t(wallet.walletName) })}
                  </Button>
                ) : (
                  <Button icon={Link2} onClick={onConnectWallet}>
                    {t("Connect OKX Wallet")}
                  </Button>
                )}
              </div>
            )}
            {!pasting && !needsPass && (
              <button type="button" className="link" onClick={() => setPasting(true)}>
                {linked ? t("Move it to another address") : t("On a phone? Paste your wallet's address")}
              </button>
            )}
            {pasting && (
              <form onSubmit={handlePaste}>
                <Field
                  label={t("Your wallet's address")}
                  hint={t("Copy it from OKX Wallet. Addresses starting with 0x or XKO both work.")}
                  error={pasted.trim() && !target ? t("That isn't a valid address.") : ""}
                >
                  <input
                    className="input code"
                    placeholder="0x…"
                    autoCapitalize="none"
                    autoComplete="off"
                    spellCheck="false"
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value)}
                  />
                </Field>
                <div className="actions">
                  <Button type="submit" variant="primary" icon={Link2} busy={busy === "link"} disabled={!!busy || !target}>
                    {busy === "link" ? t("Linking") : t("Link this address")}
                  </Button>
                  <Button disabled={!!busy} onClick={() => setPasting(false)}>
                    {t("Cancel")}
                  </Button>
                </div>
                <p className="care-note">{t("Wrong address? This browser's key can move the pass again.")}</p>
              </form>
            )}
            {needsPass && <p className="care-note">{t("Claim a voucher or mint a SigilPass first.")}</p>}
            {stranger.data && (
              <Notice title={t("Your wallet holds a pass for a different key")}>
                <p>{t("A wallet can hold one pass. If this one isn't yours, send it back to make room.")}</p>
                <div className="actions">
                  <Button small icon={Undo2} busy={busy === "return"} disabled={!!busy} onClick={handleReturn}>
                    {t("Send it back")}
                  </Button>
                </div>
              </Notice>
            )}
            <TxNotice status={linkStatus} failTitle={t("The wallet wasn't linked")}>
              {linkStatus?.note && <p>{linkStatus.note}</p>}
            </TxNotice>
          </div>

          <div>
            <h3>
              {t("Paper backup")}
              {hasBackup && <Tag tone="blue">{t("On")}</Tag>}
            </h3>
            <p>
              {hasBackup
                ? t("Your code can move this pass to a new key. It can't be changed or turned off.")
                : t("A code to write down. If you lose this browser, it moves your pass to a new key.")}
            </p>
            {!hasBackup && !backup && (
              <div className="actions">
                <Button variant="blue" icon={ScrollText} busy={busy === "make"} disabled={!!busy || needsPass} onClick={handleMakeBackup}>
                  {busy === "make" ? t("Creating the code") : t("Create a paper backup")}
                </Button>
              </div>
            )}
            {!backup && (
              <TxNotice status={backupStatus} failTitle={t("The backup wasn't turned on")}>
                {backupStatus?.note && <p>{backupStatus.note}</p>}
              </TxNotice>
            )}
          </div>

          <div>
            <h3>{t("Recover a pass")}</h3>
            <p>{t("Lost your key? Enter the code from your paper backup.")}</p>
            {recovering ? (
              <form onSubmit={handleRecover}>
                <Field
                  label={t("Recovery code")}
                  hint={t("Twelve groups of four. Never enter a wallet's recovery phrase here.")}
                  error={
                    code.replace(/[\s-]/g, "").length >= 48 && !decoded ? t("That code has a mistake in it. Check each group.") : ""
                  }
                >
                  <textarea
                    className="input code"
                    rows={3}
                    spellCheck="false"
                    autoComplete="off"
                    autoCapitalize="characters"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </Field>
                {LIVE && (
                  <p className="care-note">
                    {t("This replaces the key in this browser. Back that key up first if it holds vouchers.")}
                  </p>
                )}
                <div className="actions">
                  <Button type="submit" variant="blue" icon={LifeBuoy} busy={busy === "recover"} disabled={!!busy || !decoded}>
                    {busy === "recover" ? t("Signing, this takes a few seconds") : t("Recover pass")}
                  </Button>
                  <Button disabled={!!busy} onClick={() => setRecovering(false)}>
                    {t("Cancel")}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="actions">
                <Button icon={LifeBuoy} onClick={() => setRecovering(true)}>
                  {t("Enter a code")}
                </Button>
              </div>
            )}
            {behind.data > 0 && busy !== "recover" && (
              <Notice title={t("Some vouchers are still on your old key")}>
                <div className="actions">
                  <Button small icon={WalletCards} busy={busy === "move"} disabled={!!busy} onClick={handleMove}>
                    {t("Move them to your new key")}
                  </Button>
                </div>
              </Notice>
            )}
            <TxNotice status={recoverStatus} failTitle={t("That didn't go through")}>
              {recoverStatus?.note && <p>{recoverStatus.note}</p>}
            </TxNotice>
          </div>
        </div>
        <p className="care-note">
          {carries
            ? t("Recovery brings back your pass and your vouchers. Spending passes you gave out stop working.")
            : t("Recovery moves the pass. Vouchers stay with the key that claimed them, so back up your key as well.")}
        </p>
      </section>

      {backup && (
        <section className="panel paper print-area">
          <h2>{t("Write this down")}</h2>
          <p className="panel-lead">{t("Anyone with this code can take over your pass. It's shown only once.")}</p>
          <ol className="paper-code">
            {backup.code.split("-").map((group, i) => (
              <li key={i}>{group}</li>
            ))}
          </ol>
          <dl className="totals">
            <div>
              <dt>{t("SigilPass number")}</dt>
              <dd>{String(pass?.tokenId ?? 1)}</dd>
            </div>
            <div>
              <dt>{t("Recovery key")}</dt>
              <dd>
                <Hash value={backup.hash} head={8} tail={6} />
              </dd>
            </div>
          </dl>
          <div className="no-print paper-steps">
            <div className="actions">
              <Button small icon={Printer} onClick={() => window.print()}>
                {t("Print")}
              </Button>
              <Button
                small
                icon={Download}
                onClick={() => download(`SigilPay\n${backup.code}\n`, "text/plain", "sigilpass-paper-backup.txt")}
              >
                {t("Save as a file")}
              </Button>
            </div>
            <Field label={t("Type the last group to show you have it")}>
              <input
                className="input code paper-check"
                maxLength={4}
                autoComplete="off"
                spellCheck="false"
                autoCapitalize="characters"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </Field>
            <div className="actions">
              <Button variant="blue" busy={busy === "backup"} disabled={!!busy || !confirmed} onClick={handleTurnOnBackup}>
                {busy === "backup" ? t("Turning it on") : t("Turn on paper backup")}
              </Button>
              <Button disabled={!!busy} onClick={() => setBackup(null)}>
                {t("Discard this code")}
              </Button>
            </div>
            <TxNotice status={backupStatus} failTitle={t("The backup wasn't turned on")}>
              {backupStatus?.note && <p>{backupStatus.note}</p>}
            </TxNotice>
          </div>
        </section>
      )}
    </>
  );
}
