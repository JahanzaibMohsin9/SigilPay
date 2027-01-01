import React, { useEffect, useRef, useState } from "react";
import { Ban, Download, FolderOpen, KeyRound } from "lucide-react";
import { ZeroAddress, ZeroHash, getBytes, keccak256, parseUnits, toUtf8Bytes } from "ethers";
import { generateMLDSA65, readIdentityBackup, signMLDSA65 } from "../lib/pq.js";
import { computeGrantPassDigest, computePassId, computePassRedeemDigest, computeRevokePassDigest } from "../lib/contracts.js";
import { DEPLOYED, readAddress, shortAddr, verifyMLDSA65OnChain } from "../lib/xlayer.js";
import { LIVE, amountText, billNumber, loadCampaign, loadVoucher, read, send } from "../lib/live.js";
import { download } from "../lib/download.js";
import { savedList, storage } from "../lib/storage.js";
import { t } from "../lib/i18n.js";
import { Button, Field, Notice, SectionHead, Sigil, Tag, TxLink, friendlyError, nextPaint, useToast } from "./ui.jsx";

const STORE = "sigilpay.passes.v1";
const PASS_DAYS = 30;
const seconds = (days) => Math.floor(Date.now() / 1000) + days * 86400;

const savedPasses = () => savedList(STORE).filter((p) => p.vault === DEPLOYED.vaultAddress);

/** Returns false if the browser refused to keep the pass and its key. */
const savePass = (entry) => storage.set(STORE, JSON.stringify([entry, ...savedList(STORE).filter((p) => p.id !== entry.id)]));

/** Everything the other person needs to spend from a pass. Whoever has the file can use it. */
const passFile = (p) =>
  JSON.stringify(
    {
      protocol: "SigilPay",
      kind: "spending-pass",
      version: 1,
      vault: p.vault,
      passId: p.id,
      publicKeyHex: p.publicKeyHex,
      secretKeyHex: p.secretKeyHex,
    },
    null,
    2
  );

/** What the vault says about a saved pass, or null if it was never created there. */
async function loadSpendingPass(saved) {
  const p = await read.vault.spendingPasses(saved.id);
  if (p.voucherId === ZeroHash) return null;
  const { decimals, symbol } = await loadCampaign((await read.vault.vouchers(p.voucherId)).campaignId);
  return {
    ...saved,
    voucherId: p.voucherId,
    merchant: p.merchantLimit,
    decimals,
    symbol,
    maxAmount: p.maxAmount,
    spent: p.spent,
    maxUses: Number(p.maxUses),
    uses: Number(p.uses),
    expired: Number(p.expiresAt) <= Date.now() / 1000,
    active: p.active && Number(p.expiresAt) > Date.now() / 1000,
  };
}

/** Parses a typed amount, or null if it isn't one. */
export function parseAmount(text, decimals) {
  try {
    const units = parseUnits(String(text).trim(), decimals);
    return units > 0n ? units : null;
  } catch {
    return null;
  }
}

export default function SpendingPasses({ identity, wallet, onConnectWallet, campaign, voucher, onChanged }) {
  const unit = LIVE && campaign ? campaign : { symbol: "USDT", decimals: 6 };
  const [merchant, setMerchant] = useState("");
  const [limit, setLimit] = useState(LIVE ? "" : "15");
  const [uses, setUses] = useState("2");
  const [passes, setPasses] = useState([]);
  const [log, setLog] = useState({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const toast = useToast();
  const fileRef = useRef(null);

  const voucherId = voucher?.voucherId;
  const shop = readAddress(merchant);
  const merchantOk = merchant.trim() ? Boolean(shop) && shop !== ZeroAddress : true;
  const maxAmount = parseAmount(limit, unit.decimals);
  const usesOk = /^[1-9]\d{0,4}$/.test(uses.trim());
  const ready = merchantOk && maxAmount && usesOk && (!LIVE || (merchant.trim() && voucher?.active && wallet));
  const text = (units, of = unit) => `${amountText(units, of.decimals)} ${of.symbol}`;
  const say = (id, entry) => setLog((prev) => ({ ...prev, [id]: entry }));

  // Passes from this voucher, and any that someone else handed over.
  async function loadMine() {
    const mine = savedPasses().filter((p) => p.given || p.voucherId === voucherId);
    return (await Promise.all(mine.map(loadSpendingPass))).filter(Boolean);
  }

  const refresh = async () => setPasses(await loadMine());

  useEffect(() => {
    setLog({});
    setError("");
    if (!LIVE) {
      setPasses([]);
      return undefined;
    }
    let current = true;
    loadMine()
      .then((found) => current && setPasses(found))
      .catch(() => {});
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voucherId, identity.fingerprint]);

  async function handleOpenFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const json = await file.text();
      const { kind, vault, passId } = JSON.parse(json);
      if (kind !== "spending-pass" || vault !== DEPLOYED.vaultAddress) throw new Error("wrong file");
      const { publicKeyHex, secretKeyHex } = readIdentityBackup(json);
      const entry = { id: passId, vault, publicKeyHex, secretKeyHex, given: true };
      // A pass this browser made stays its own, so it can still be cancelled here.
      if (!savedPasses().some((p) => p.id === passId)) {
        if (!(await loadSpendingPass(entry))) throw new Error("no such pass");
        savePass(entry);
      }
      await refresh();
      toast(t("Pass opened. It's in the list below."));
    } catch {
      toast(t("That file couldn't be used. Choose a SigilPay pass file."), "bad");
    }
  }

  async function handleIssue(e) {
    e.preventDefault();
    setBusy("issue");
    setError("");
    await nextPaint();
    try {
      const key = generateMLDSA65();
      if (!LIVE) {
        setPasses((prev) => [
          {
            id: key.fingerprint,
            key,
            merchant: shop || ZeroAddress,
            decimals: unit.decimals,
            symbol: unit.symbol,
            maxAmount,
            spent: 0n,
            maxUses: Number(uses),
            uses: 0,
            active: true,
          },
          ...prev,
        ]);
        return;
      }
      const { nonce } = await loadVoucher(campaign.id, identity.fingerprint);
      const terms = { merchantLimit: shop, maxAmount, maxUses: Number(uses), expiresAt: seconds(PASS_DAYS) };
      const digest = computeGrantPassDigest({
        vaultAddress: DEPLOYED.vaultAddress,
        voucherId,
        passKeyHash: key.fingerprint,
        ...terms,
        nonce,
      });
      const id = computePassId(voucherId, key.fingerprint);
      // Saved before sending, so the key isn't lost if the page closes while waiting.
      const entry = {
        id,
        vault: DEPLOYED.vaultAddress,
        voucherId,
        merchant: shop,
        publicKeyHex: key.publicKeyHex,
        secretKeyHex: key.secretKeyHex,
      };
      if (!savePass(entry)) throw new Error(t("This browser won't store the pass's key, so the pass couldn't be used."));
      const { hash } = await send({
        contract: "vault",
        call: "grantSpendingPass",
        args: [
          voucherId,
          key.fingerprint,
          shop,
          terms.maxAmount,
          terms.maxUses,
          terms.expiresAt,
          identity.publicKeyHex,
          signMLDSA65(digest, identity.secretKey).signatureHex,
        ],
        wallet,
      });
      await refresh().catch(() => {});
      say(id, { ok: true, msg: t("Pass created. Save its file and send that to whoever will use it."), hash });
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy("");
    }
  }

  async function handleSpend(pass, amount) {
    if (pass.spent + amount > pass.maxAmount) {
      say(pass.id, {
        ok: false,
        msg: t("Refused. {total} would go over the {limit} limit.", {
          total: text(pass.spent + amount, pass),
          limit: text(pass.maxAmount, pass),
        }),
      });
      return;
    }
    if (pass.uses + 1 > pass.maxUses) {
      say(pass.id, { ok: false, msg: t("Refused. All {count} uses are spent.", { count: pass.maxUses }) });
      return;
    }
    setBusy(pass.id);
    await nextPaint();
    try {
      if (LIVE) {
        const { uses: used } = await read.vault.spendingPasses(pass.id);
        const billId = billNumber(pass.id);
        const deadline = seconds(1);
        const digest = computePassRedeemDigest({
          vaultAddress: DEPLOYED.vaultAddress,
          passId: pass.id,
          merchant: pass.merchant,
          amount,
          billId,
          uses: used,
          deadline,
        });
        const { signatureHex } = signMLDSA65(digest, getBytes(pass.secretKeyHex));
        const { hash } = await send({
          contract: "vault",
          call: "redeemWithPass",
          args: [pass.id, pass.merchant, amount, billId, deadline, pass.publicKeyHex, signatureHex],
          wallet,
        });
        // The payment went through, so a failed re-read of the totals isn't an error.
        await refresh().catch(() => {});
        say(pass.id, { ok: true, msg: t("{amount} paid to the shop.", { amount: text(amount, pass) }), hash });
        onChanged();
        return;
      }
      const digest = getBytes(keccak256(toUtf8Bytes(`PASS_SPEND::${pass.id}::${amount}::${Date.now()}`)));
      const { signature } = signMLDSA65(digest, pass.key.secretKey);
      const check = await verifyMLDSA65OnChain(pass.key.publicKey, signature, digest);
      if (!check.valid) throw new Error(t("X Layer refused the signature."));
      setPasses((prev) => prev.map((p) => (p.id === pass.id ? { ...p, spent: p.spent + amount, uses: p.uses + 1 } : p)));
      say(pass.id, {
        ok: true,
        msg: t("{amount} approved. X Layer checked the pass key in {ms} ms.", { amount: text(amount, pass), ms: check.latencyMs }),
      });
    } catch (err) {
      say(pass.id, { ok: false, msg: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function handleRevoke(pass) {
    if (!LIVE) {
      setPasses((prev) => prev.map((p) => (p.id === pass.id ? { ...p, active: false } : p)));
      say(pass.id, null);
      return;
    }
    setBusy(pass.id);
    await nextPaint();
    try {
      const { nonce } = await loadVoucher(campaign.id, identity.fingerprint);
      const digest = computeRevokePassDigest({
        vaultAddress: DEPLOYED.vaultAddress,
        voucherId,
        passId: pass.id,
        nonce,
      });
      const { hash } = await send({
        contract: "vault",
        call: "revokeSpendingPass",
        args: [voucherId, pass.id, identity.publicKeyHex, signMLDSA65(digest, identity.secretKey).signatureHex],
        wallet,
      });
      await refresh().catch(() => {});
      say(pass.id, { ok: true, msg: t("Pass cancelled."), hash });
      onChanged();
    } catch (err) {
      say(pass.id, { ok: false, msg: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="panel">
      <SectionHead
        title={t("Share a spending pass")}
        action={
          LIVE && (
            <Button small icon={FolderOpen} onClick={() => fileRef.current?.click()}>
              {t("Open a pass file")}
            </Button>
          )
        }
      >
        {t("Give a relative, a teammate or an AI agent their own key with a spending limit. You can cancel it at any time.")}
      </SectionHead>
      <input ref={fileRef} type="file" accept="application/json" hidden onChange={handleOpenFile} />
      {LIVE && !(voucher?.active && wallet) ? (
        <Notice title={voucher?.active ? t("Connect a wallet to share a pass") : t("Claim a voucher first")}>
          {voucher?.active ? (
            <>
              <p>{t("The free relayer covers claims and payments. Passes need a wallet with a little OKB for gas.")}</p>
              <div className="actions">
                <Button small onClick={onConnectWallet}>
                  {t("Connect a wallet")}
                </Button>
              </div>
            </>
          ) : (
            <p>{t("A pass spends from a voucher you hold.")}</p>
          )}
        </Notice>
      ) : (
        <form className="pass-form" onSubmit={handleIssue}>
          <Field
            label={t("Shop address")}
            hint={LIVE ? t("The pass only works at this shop, for 30 days.") : t("Leave empty for any approved shop.")}
            error={merchantOk ? "" : t("That isn't a valid address.")}
          >
            <input
              className="input code"
              placeholder="0x…"
              spellCheck="false"
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
            />
          </Field>
          <Field label={t("Limit in {token}", { token: unit.symbol })}>
            <input className="input" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
          </Field>
          <Field label={t("Number of uses")}>
            <input className="input" inputMode="numeric" value={uses} onChange={(e) => setUses(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" icon={KeyRound} busy={busy === "issue"} disabled={!ready || !!busy}>
            {t("Create pass")}
          </Button>
        </form>
      )}
      {error && (
        <Notice tone="bad" title={t("The pass wasn't created")}>
          {error}
        </Notice>
      )}

      {passes.length > 0 && (
        <ul className="passes">
          {passes.map((p) => {
            const entry = log[p.id];
            const step = p.maxAmount / 3n || 1n;
            const over = p.maxAmount + step;
            return (
              <li key={p.id} className={p.active ? "" : "is-off"}>
                <Sigil hash={p.id} size={56} />
                <div className="pass-info">
                  <div className="pass-title">
                    <strong>{t("{spent} of {limit} spent", { spent: text(p.spent, p), limit: text(p.maxAmount, p) })}</strong>
                    <Tag tone={p.active ? "green" : "plain"}>{p.active ? t("Active") : p.expired ? t("Expired") : t("Cancelled")}</Tag>
                  </div>
                  <div className="meter" aria-hidden="true">
                    <i style={{ width: `${Math.min(100, Number((p.spent * 100n) / (p.maxAmount || 1n)))}%` }} />
                  </div>
                  <p>
                    {t("{used} of {count} uses, at {shop}", {
                      used: p.uses,
                      count: p.maxUses,
                      shop: p.merchant === ZeroAddress ? t("any approved shop") : shortAddr(p.merchant),
                    })}
                  </p>
                  {entry && (
                    <p className={entry.ok ? "is-good" : "is-bad"} role="status">
                      {entry.msg} {entry.hash && <TxLink hash={entry.hash} />}
                    </p>
                  )}
                </div>
                {p.active && (!LIVE || wallet) && (
                  <div className="actions">
                    <Button small busy={busy === p.id} disabled={!!busy} onClick={() => handleSpend(p, step)}>
                      {t("Spend {amount}", { amount: text(step, p) })}
                    </Button>
                    <Button small disabled={!!busy} onClick={() => handleSpend(p, over)}>
                      {t("Try {amount}", { amount: text(over, p) })}
                    </Button>
                    {LIVE && !p.given && (
                      <Button small icon={Download} onClick={() => download(passFile(p), "application/json", `sigilpay-pass-${p.id.slice(2, 10)}.json`)}>
                        {t("Save pass file")}
                      </Button>
                    )}
                    {!p.given && (
                      <Button small variant="danger" icon={Ban} disabled={!!busy} onClick={() => handleRevoke(p)}>
                        {t("Cancel pass")}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
