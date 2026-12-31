import React, { useRef, useState } from "react";
import { Ban, Download, KeyRound, RefreshCw, ShieldCheck, Ticket, Upload } from "lucide-react";
import { BrowserProvider, Contract, keccak256, toUtf8Bytes, getBytes, Wallet, isAddress } from "ethers";
import {
  signMLDSA65,
  generateMLDSA65,
  exportIdentityBackup,
  importIdentityBackup,
  rotateBrowserIdentity,
} from "../lib/pq.js";
import { DEPLOYED, verifyMLDSA65OnChain, toXkoAddress, shortAddr, txExplorerLink } from "../lib/xlayer.js";
import {
  SIGIL_SBT_ABI,
  SIGIL_VAULT_ABI,
  computeSbtMintDigest,
  computeClaimDigest,
  computeOpenDropNullifier,
  computeVoucherId,
} from "../lib/contracts.js";
import { buildSigilPassSvg, parseClaimUrlParams } from "../lib/sbtSvg.js";
import {
  Button,
  CopyButton,
  Field,
  Hash,
  Notice,
  PageHead,
  SectionHead,
  Sigil,
  Stamp,
  Tag,
  Voucher,
  friendlyError,
  nextPaint,
  shortHash,
  useToast,
} from "./ui.jsx";

const ANY_MERCHANT = "0x0000000000000000000000000000000000000000";

function download(contents, type, filename) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ClaimAndSBT({ identity, setIdentity, wallet, onConnectWallet }) {
  const toast = useToast();
  const [urlInit] = useState(() => parseClaimUrlParams(window.location.search));
  const [campaignId, setCampaignId] = useState(urlInit.campaign || String(DEPLOYED.demoCampaignId || 1));
  const [accessCode, setAccessCode] = useState(urlInit.code || "XLAYERPQ");
  const [claimStatus, setClaimStatus] = useState(null);
  const [sbtStatus, setSbtStatus] = useState(null);
  const [verifiedTxCount, setVerifiedTxCount] = useState(1);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [busy, setBusy] = useState("");
  const fileInputRef = useRef(null);

  const [passes, setPasses] = useState([]);
  const [passMerchant, setPassMerchant] = useState("");
  const [passMaxAmount, setPassMaxAmount] = useState("15");
  const [passMaxUses, setPassMaxUses] = useState("2");
  const [passLog, setPassLog] = useState({});
  const [passBusy, setPassBusy] = useState("");

  const [fallbackAddr] = useState(() => Wallet.createRandom().address);
  const activeAddress = wallet?.address || fallbackAddr;
  const xkoAddr = toXkoAddress(activeAddress);

  const campaignOk = /^\d+$/.test(campaignId.trim());
  const merchantOk = !passMerchant.trim() || isAddress(passMerchant.trim());
  const passOk = merchantOk && Number(passMaxAmount) > 0 && Number.isInteger(Number(passMaxUses)) && Number(passMaxUses) > 0;

  const svgMarkup = buildSigilPassSvg({
    tokenId: 1,
    tierLabel: "Citizen",
    mlDsaKeyHash: identity.fingerprint,
    address: activeAddress,
    verifiedTxCount,
  });

  function resetProofs() {
    setClaimStatus(null);
    setSbtStatus(null);
  }

  function handleBackup() {
    download(
      exportIdentityBackup(identity),
      "application/json",
      `sigilpay-mldsa65-${identity.fingerprint.slice(2, 10)}.json`
    );
    toast("Key saved. The file isn't encrypted, so keep it somewhere private.");
  }

  function handleImportFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const restored = importIdentityBackup(String(reader.result));
        setIdentity(restored);
        resetProofs();
        toast(`Key ${shortHash(restored.fingerprint)} restored.`);
      } catch (err) {
        toast(`That file couldn't be used. ${err.message}`, "bad");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  function handleRotate() {
    setIdentity(rotateBrowserIdentity());
    resetProofs();
    setConfirmRotate(false);
    toast("New key created. Your pattern has changed with it.");
  }

  async function handleMintSBT() {
    setBusy("mint");
    setSbtStatus(null);
    await nextPaint();
    try {
      const sbtAddr = DEPLOYED.sbtAddress || "0x0000000000000000000000000000000000005B71";
      const digest = computeSbtMintDigest({
        sbtAddress: sbtAddr,
        recipient: activeAddress,
        mlDsaKeyHash: identity.fingerprint,
      });
      const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);
      const check = await verifyMLDSA65OnChain(identity.publicKey, signature, getBytes(digest));
      if (!check.valid) throw new Error("X Layer refused this signature.");

      let txHash = "";
      if (wallet?.provider && DEPLOYED.sbtAddress) {
        const signer = await new BrowserProvider(wallet.provider).getSigner();
        const sbt = new Contract(DEPLOYED.sbtAddress, SIGIL_SBT_ABI, signer);
        const tx = await sbt.mintWithProof(activeAddress, identity.publicKeyHex, signatureHex);
        txHash = (await tx.wait()).hash;
      }
      setVerifiedTxCount((c) => c + 1);
      setSbtStatus({ txHash, latencyMs: check.latencyMs });
    } catch (err) {
      setSbtStatus({ error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  async function handleClaimVoucher(e) {
    e.preventDefault();
    setBusy("claim");
    setClaimStatus(null);
    await nextPaint();
    try {
      const cid = BigInt(campaignId.trim());
      const nullifier = computeOpenDropNullifier(cid, 1, identity.fingerprint);
      const voucherId = computeVoucherId(cid, identity.fingerprint);
      const vaultAddr = DEPLOYED.vaultAddress || "0x0000000000000000000000000000000000005161";
      const digest = computeClaimDigest({
        vaultAddress: vaultAddr,
        campaignId: cid,
        round: 1,
        nullifier,
        mlDsaKeyHash: identity.fingerprint,
        owner: activeAddress,
      });

      const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);
      const check = await verifyMLDSA65OnChain(identity.publicKey, signature, getBytes(digest));
      if (!check.valid) throw new Error("X Layer refused this signature.");

      let txHash = "";
      if (wallet?.provider && DEPLOYED.vaultAddress) {
        const signer = await new BrowserProvider(wallet.provider).getSigner();
        const vault = new Contract(DEPLOYED.vaultAddress, SIGIL_VAULT_ABI, signer);
        const tx = await vault.claimVoucher(
          cid,
          nullifier,
          [],
          accessCode,
          activeAddress,
          identity.publicKeyHex,
          signatureHex
        );
        txHash = (await tx.wait()).hash;
      }
      setVerifiedTxCount((c) => c + 1);
      setClaimStatus({ txHash, voucherId, nullifier, campaign: cid.toString(), latencyMs: check.latencyMs });
    } catch (err) {
      setClaimStatus({ error: friendlyError(err) });
    } finally {
      setBusy("");
    }
  }

  function handleIssuePass(e) {
    e.preventDefault();
    const subKey = generateMLDSA65();
    const merchant = passMerchant.trim() || ANY_MERCHANT;
    const digest = keccak256(
      toUtf8Bytes(`SIGIL_PASS::${identity.fingerprint}::${subKey.fingerprint}::${passMaxAmount}::${passMaxUses}`)
    );
    signMLDSA65(digest, identity.secretKey);
    setPasses((prev) => [
      {
        id: subKey.fingerprint,
        subKey,
        merchant: merchant === ANY_MERCHANT ? "any approved shop" : shortAddr(merchant),
        maxAmount: Number(passMaxAmount),
        spent: 0,
        maxUses: Number(passMaxUses),
        uses: 0,
        active: true,
      },
      ...prev,
    ]);
  }

  async function handlePassSpend(pass, amount) {
    const log = (ok, msg) => setPassLog((prev) => ({ ...prev, [pass.id]: { ok, msg } }));
    if (pass.spent + amount > pass.maxAmount) {
      log(false, `Refused. $${pass.spent + amount} would go over the $${pass.maxAmount} limit.`);
      return;
    }
    if (pass.uses + 1 > pass.maxUses) {
      log(false, `Refused. All ${pass.maxUses} uses are spent.`);
      return;
    }
    setPassBusy(pass.id);
    await nextPaint();
    try {
      const digest = getBytes(keccak256(toUtf8Bytes(`PASS_SPEND::${pass.id}::${amount}::${Date.now()}`)));
      const { signature } = signMLDSA65(digest, pass.subKey.secretKey);
      const check = await verifyMLDSA65OnChain(pass.subKey.publicKey, signature, digest);
      if (!check.valid) throw new Error("X Layer refused this signature.");
      setPasses((prev) =>
        prev.map((p) => (p.id === pass.id ? { ...p, spent: p.spent + amount, uses: p.uses + 1 } : p))
      );
      log(true, `$${amount} approved. X Layer checked the pass key in ${check.latencyMs} ms.`);
    } catch (err) {
      log(false, friendlyError(err));
    } finally {
      setPassBusy("");
    }
  }

  function handleRevokePass(id) {
    setPasses((prev) => prev.map((p) => (p.id === id ? { ...p, active: false } : p)));
    setPassLog((prev) => ({ ...prev, [id]: null }));
  }

  const claimed = claimStatus && !claimStatus.error;

  return (
    <div className="page">
      <PageHead title="Claim a voucher">
        Your browser holds the key and signs the claim. You don&rsquo;t need a wallet to try it.
      </PageHead>

      <div className="split">
        <section className="panel">
          <h2>Voucher details</h2>
          <form onSubmit={handleClaimVoucher}>
            <div className="form-row">
              <Field label="Campaign number" error={campaignOk ? "" : "Use a whole number, such as 1."}>
                <input
                  className="input"
                  inputMode="numeric"
                  value={campaignId}
                  onChange={(e) => setCampaignId(e.target.value)}
                />
              </Field>
              <Field label="Access code" hint="Filled in for you by a drop link.">
                <input
                  className="input code"
                  autoCapitalize="characters"
                  spellCheck="false"
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value)}
                />
              </Field>
            </div>
            <div className="actions">
              <Button type="submit" variant="primary" icon={Ticket} busy={busy === "claim"} disabled={!!busy || !campaignOk}>
                {busy === "claim" ? "Checking with X Layer" : "Sign and claim"}
              </Button>
              {!wallet && <Button onClick={onConnectWallet}>Connect a wallet</Button>}
            </div>
          </form>

          {claimStatus?.error && (
            <Notice tone="bad" title="The claim didn't go through">
              {claimStatus.error}
            </Notice>
          )}

          <div className={`claim-voucher ${claimed ? "" : "is-draft"}`}>
            <Voucher
              kind="Campaign voucher"
              serial={claimed ? shortHash(claimStatus.voucherId, 8, 4) : "Not claimed yet"}
              value={`No. ${claimed ? claimStatus.campaign : campaignOk ? campaignId.trim() : "?"}`}
              rows={[
                ["Held by key", <Hash key="k" value={identity.fingerprint} head={8} tail={4} />],
                ["One-time code", claimed ? <Hash key="n" value={claimStatus.nullifier} head={8} tail={4} /> : "Made when you claim"],
              ]}
              hash={claimed ? claimStatus.voucherId : ""}
              sigilLabel="Pattern drawn from this voucher's number"
              stamp={claimed && <Stamp>Verified</Stamp>}
            />
          </div>
          {claimed && (
            <Notice tone="good" title={claimStatus.txHash ? "Voucher claimed on X Layer" : "X Layer accepted your signature"}>
              {claimStatus.txHash ? (
                <a href={txExplorerLink(claimStatus.txHash)} target="_blank" rel="noreferrer">
                  View transaction {shortAddr(claimStatus.txHash)}
                </a>
              ) : (
                `Checked on mainnet in ${claimStatus.latencyMs} ms. No transaction was sent, because this demo isn't connected to a deployed vault.`
              )}
            </Notice>
          )}
        </section>

        <section className="panel">
          <h2>Your SigilPass</h2>
          <p className="panel-lead">
            An ID tied to your key. It can&rsquo;t be sold or transferred, and the artwork is stored onchain.
          </p>
          <img
            className="pass-art"
            src={`data:image/svg+xml;utf8,${encodeURIComponent(svgMarkup)}`}
            alt={`SigilPass for key ${shortHash(identity.fingerprint)}, ${verifiedTxCount} verified transactions`}
          />
          <div className="actions">
            <Button variant="primary" icon={ShieldCheck} busy={busy === "mint"} disabled={!!busy} onClick={handleMintSBT}>
              {busy === "mint" ? "Checking with X Layer" : "Prove and mint"}
            </Button>
            <Button
              icon={Download}
              onClick={() => download(svgMarkup, "image/svg+xml", `sigilpass-sbt-${identity.fingerprint.slice(2, 10)}.svg`)}
            >
              Save image
            </Button>
          </div>
          {sbtStatus?.error && (
            <Notice tone="bad" title="The pass wasn't minted">
              {sbtStatus.error}
            </Notice>
          )}
          {sbtStatus && !sbtStatus.error && (
            <Notice tone="good" title={sbtStatus.txHash ? "SigilPass minted on X Layer" : "X Layer accepted your proof"}>
              {sbtStatus.txHash ? (
                <a href={txExplorerLink(sbtStatus.txHash)} target="_blank" rel="noreferrer">
                  View transaction {shortAddr(sbtStatus.txHash)}
                </a>
              ) : (
                `Checked on mainnet in ${sbtStatus.latencyMs} ms. Nothing was minted, because this demo isn't connected to a deployed contract.`
              )}
            </Notice>
          )}

          <div className="key-row">
            <Sigil hash={identity.fingerprint} size={56} label="Pattern drawn from your key" />
            <div>
              <strong>Your key</strong>
              <Hash value={identity.fingerprint} head={12} tail={6} />
            </div>
          </div>
          <div className="key-address">
            <div>
              <span>{wallet ? "X Layer address" : "Temporary X Layer address"}</span>
              <span className="hash hash-full">{xkoAddr}</span>
            </div>
            <CopyButton text={xkoAddr} what="Copying the address" />
          </div>
          <input ref={fileInputRef} type="file" accept="application/json" hidden onChange={handleImportFile} />
          {confirmRotate ? (
            <div className="confirm" role="alertdialog" aria-label="Replace your key">
              <p>Replace your key? Without a backup, you lose access to anything the current one holds.</p>
              <div className="actions">
                <Button small variant="danger" onClick={handleRotate}>
                  Replace key
                </Button>
                <Button small autoFocus onClick={() => setConfirmRotate(false)}>
                  Keep current key
                </Button>
              </div>
            </div>
          ) : (
            <div className="actions">
              <Button small icon={Download} onClick={handleBackup}>
                Back up key
              </Button>
              <Button small icon={Upload} onClick={() => fileInputRef.current?.click()}>
                Restore key
              </Button>
              <Button small icon={RefreshCw} onClick={() => setConfirmRotate(true)}>
                New key
              </Button>
            </div>
          )}
        </section>
      </div>

      <section className="panel">
        <SectionHead title="Share a spending pass">
          Give a relative, a teammate or an AI agent their own key with a spending limit. You can cancel it at any time.
        </SectionHead>
        <form className="pass-form" onSubmit={handleIssuePass}>
          <Field label="Shop address" hint="Leave empty for any approved shop." error={merchantOk ? "" : "That isn't a valid address."}>
            <input
              className="input code"
              placeholder="0x…"
              spellCheck="false"
              value={passMerchant}
              onChange={(e) => setPassMerchant(e.target.value)}
            />
          </Field>
          <Field label="Limit in USDT">
            <input className="input" type="number" min="1" step="any" value={passMaxAmount} onChange={(e) => setPassMaxAmount(e.target.value)} />
          </Field>
          <Field label="Number of uses">
            <input className="input" type="number" min="1" step="1" value={passMaxUses} onChange={(e) => setPassMaxUses(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" icon={KeyRound} disabled={!passOk}>
            Create pass
          </Button>
        </form>

        {passes.length > 0 && (
          <ul className="passes">
            {passes.map((p) => {
              const log = passLog[p.id];
              return (
                <li key={p.id} className={p.active ? "" : "is-off"}>
                  <Sigil hash={p.id} size={56} />
                  <div className="pass-info">
                    <div className="pass-title">
                      <strong>
                        ${p.spent} of ${p.maxAmount} spent
                      </strong>
                      <Tag tone={p.active ? "green" : "plain"}>{p.active ? "Active" : "Cancelled"}</Tag>
                    </div>
                    <div className="meter" aria-hidden="true">
                      <i style={{ width: `${Math.min(100, (p.spent / p.maxAmount) * 100)}%` }} />
                    </div>
                    <p>
                      {p.uses} of {p.maxUses} uses, at {p.merchant}
                    </p>
                    {log && <p className={log.ok ? "is-good" : "is-bad"} role="status">{log.msg}</p>}
                  </div>
                  {p.active && (
                    <div className="actions">
                      <Button small busy={passBusy === p.id} onClick={() => handlePassSpend(p, 5)}>
                        Spend $5
                      </Button>
                      <Button small onClick={() => handlePassSpend(p, p.maxAmount + 5)}>
                        Try ${p.maxAmount + 5}
                      </Button>
                      <Button small variant="danger" icon={Ban} onClick={() => handleRevokePass(p.id)}>
                        Cancel pass
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
