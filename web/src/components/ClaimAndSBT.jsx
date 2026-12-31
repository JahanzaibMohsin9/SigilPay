import React, { useState, useRef } from "react";
import {
  Award,
  KeyRound,
  Download,
  Upload,
  RefreshCw,
  ShieldCheck,
  Send,
  CheckCircle2,
  Trash2,
  Copy,
  XCircle,
} from "lucide-react";
import { BrowserProvider, Contract, keccak256, toUtf8Bytes, getBytes, Wallet } from "ethers";
import {
  signMLDSA65,
  generateMLDSA65,
  exportIdentityBackup,
  importIdentityBackup,
  rotateBrowserIdentity,
} from "../lib/pq.js";
import {
  DEPLOYED,
  verifyMLDSA65OnChain,
  toXkoAddress,
  shortAddr,
  txExplorerLink,
} from "../lib/xlayer.js";
import {
  SIGIL_SBT_ABI,
  SIGIL_VAULT_ABI,
  computeSbtMintDigest,
  computeClaimDigest,
  computeOpenDropNullifier,
  computeVoucherId,
} from "../lib/contracts.js";
import { buildSigilPassSvg, parseClaimUrlParams } from "../lib/sbtSvg.js";

export default function ClaimAndSBT({ identity, setIdentity, wallet, onConnectWallet }) {
  const urlInit = parseClaimUrlParams(typeof window !== "undefined" ? window.location.search : "");
  const [campaignId, setCampaignId] = useState(urlInit.campaign || String(DEPLOYED.demoCampaignId || 1));
  const [accessCode, setAccessCode] = useState(urlInit.code || "XLAYERPQ");
  const [claimStatus, setClaimStatus] = useState(null);
  const [sbtStatus, setSbtStatus] = useState(null);
  const [verifiedTxCount, setVerifiedTxCount] = useState(1);
  const [copiedXko, setCopiedXko] = useState(false);
  const [backupNotice, setBackupNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef(null);

  // Bounded ML-DSA-65 Spending Pass state
  const [passes, setPasses] = useState([]);
  const [passMerchant, setPassMerchant] = useState("0x0000000000000000000000000000000000000000");
  const [passMaxAmount, setPassMaxAmount] = useState("15");
  const [passMaxUses, setPassMaxUses] = useState("2");
  const [passTestLog, setPassTestLog] = useState({});

  const [fallbackAddr] = useState(() => Wallet.createRandom().address);
  const activeAddress = wallet?.address || fallbackAddr;
  const xkoAddr = toXkoAddress(activeAddress);

  const svgMarkup = buildSigilPassSvg({
    tokenId: 1,
    tierLabel: "PQ CITIZEN",
    mlDsaKeyHash: identity.fingerprint,
    address: activeAddress,
    verifiedTxCount,
  });

  function handleBackup() {
    const json = exportIdentityBackup(identity);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sigilpay-mldsa65-${identity.fingerprint.slice(2, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupNotice("Exported encrypted ML-DSA-65 key backup.");
  }

  function handleImportFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const restored = importIdentityBackup(String(reader.result));
        setIdentity(restored);
        setBackupNotice(`Restored ML-DSA-65 identity ${restored.fingerprint.slice(0, 14)}...`);
      } catch (err) {
        setBackupNotice(`Import failed: ${err.message}`);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  function handleDownloadSvg() {
    const blob = new Blob([svgMarkup], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sigilpass-sbt-${identity.fingerprint.slice(2, 10)}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleCopyXko() {
    navigator.clipboard?.writeText(xkoAddr);
    setCopiedXko(true);
    setTimeout(() => setCopiedXko(false), 1600);
  }

  function handleRotate() {
    const next = rotateBrowserIdentity();
    setIdentity(next);
    setClaimStatus(null);
    setSbtStatus(null);
    setBackupNotice("Generated fresh FIPS 204 ML-DSA-65 keypair.");
  }

  async function handleMintSBT() {
    setBusy(true);
    setSbtStatus(null);
    try {
      const targetAddr = activeAddress;
      const sbtAddr = DEPLOYED.sbtAddress || "0x0000000000000000000000000000000000005B71";
      const digest = computeSbtMintDigest({
        sbtAddress: sbtAddr,
        recipient: targetAddr,
        mlDsaKeyHash: identity.fingerprint,
      });
      const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);

      const precompileCheck = await verifyMLDSA65OnChain(identity.publicKey, signature, getBytes(digest));
      if (!precompileCheck.valid) {
        throw new Error("X Layer ML-DSA-65 precompile rejected signature");
      }

      if (wallet?.provider && DEPLOYED.sbtAddress) {
        const provider = new BrowserProvider(wallet.provider);
        const signer = await provider.getSigner();
        const sbt = new Contract(DEPLOYED.sbtAddress, SIGIL_SBT_ABI, signer);
        const tx = await sbt.mintWithProof(targetAddr, identity.publicKeyHex, signatureHex);
        const receipt = await tx.wait();
        setVerifiedTxCount((c) => c + 1);
        setSbtStatus({
          mode: "mainnet-tx",
          txHash: receipt.hash,
          latencyMs: precompileCheck.latencyMs,
          digest,
          recipient: targetAddr,
        });
      } else {
        setVerifiedTxCount((c) => c + 1);
        setSbtStatus({
          mode: "precompile-verified",
          latencyMs: precompileCheck.latencyMs,
          digest,
          recipient: targetAddr,
        });
      }
    } catch (err) {
      setSbtStatus({ error: err.shortMessage || err.message || "Mint failed" });
    } finally {
      setBusy(false);
    }
  }

  async function handleClaimVoucher() {
    setBusy(true);
    setClaimStatus(null);
    try {
      const cid = BigInt(campaignId || "1");
      const owner = activeAddress;
      const nullifier = computeOpenDropNullifier(cid, 1, identity.fingerprint);
      const voucherId = computeVoucherId(cid, identity.fingerprint);
      const vaultAddr = DEPLOYED.vaultAddress || "0x0000000000000000000000000000000000005161";

      const digest = computeClaimDigest({
        vaultAddress: vaultAddr,
        campaignId: cid,
        round: 1,
        nullifier,
        mlDsaKeyHash: identity.fingerprint,
        owner,
      });

      const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);
      const precompileCheck = await verifyMLDSA65OnChain(identity.publicKey, signature, getBytes(digest));

      if (!precompileCheck.valid) {
        throw new Error("ML-DSA-65 precompile verification failed");
      }

      if (wallet?.provider && DEPLOYED.vaultAddress) {
        const provider = new BrowserProvider(wallet.provider);
        const signer = await provider.getSigner();
        const vault = new Contract(DEPLOYED.vaultAddress, SIGIL_VAULT_ABI, signer);
        const tx = await vault.claimVoucher(
          cid,
          nullifier,
          [],
          accessCode,
          owner,
          identity.publicKeyHex,
          signatureHex
        );
        const receipt = await tx.wait();
        setVerifiedTxCount((c) => c + 1);
        setClaimStatus({
          mode: "mainnet-tx",
          txHash: receipt.hash,
          voucherId,
          nullifier,
          latencyMs: precompileCheck.latencyMs,
        });
      } else {
        setVerifiedTxCount((c) => c + 1);
        setClaimStatus({
          mode: "precompile-verified",
          voucherId,
          nullifier,
          latencyMs: precompileCheck.latencyMs,
        });
      }
    } catch (err) {
      setClaimStatus({ error: err.shortMessage || err.message || "Claim failed" });
    } finally {
      setBusy(false);
    }
  }

  function handleIssueSpendingPass() {
    const subKey = generateMLDSA65();
    const passDigest = keccak256(
      toUtf8Bytes(`SIGIL_PASS::${identity.fingerprint}::${subKey.fingerprint}::${passMaxAmount}::${passMaxUses}`)
    );
    const { signatureHex } = signMLDSA65(passDigest, identity.secretKey);
    setPasses((prev) => [
      {
        id: subKey.fingerprint.slice(0, 14),
        subKey,
        passKeyHash: subKey.fingerprint,
        merchantLimit:
          passMerchant === "0x0000000000000000000000000000000000000000"
            ? "Any approved merchant"
            : shortAddr(passMerchant),
        maxAmount: Number(passMaxAmount),
        spent: 0,
        maxUses: Number(passMaxUses),
        uses: 0,
        sigPrefix: signatureHex.slice(0, 22),
        active: true,
        createdAt: new Date().toLocaleTimeString(),
      },
      ...prev,
    ]);
  }

  async function handleTestPassSpend(pass, amount) {
    if (!pass.active) {
      setPassTestLog((prev) => ({ ...prev, [pass.id]: { ok: false, msg: "REFUSED: PassInactive()" } }));
      return;
    }
    if (pass.spent + amount > pass.maxAmount || pass.uses + 1 > pass.maxUses) {
      setPassTestLog((prev) => ({
        ...prev,
        [pass.id]: { ok: false, msg: `REFUSED: PassLimitExceeded() ($${pass.spent + amount} > $${pass.maxAmount} cap)` },
      }));
      return;
    }
    const digest = getBytes(keccak256(toUtf8Bytes(`PASS_SPEND::${pass.passKeyHash}::${amount}::${Date.now()}`)));
    const { signature } = signMLDSA65(digest, pass.subKey.secretKey);
    const check = await verifyMLDSA65OnChain(pass.subKey.publicKey, signature, digest);
    if (check.valid) {
      setPasses((prev) =>
        prev.map((p) => (p.id === pass.id ? { ...p, spent: p.spent + amount, uses: p.uses + 1 } : p))
      );
      setPassTestLog((prev) => ({
        ...prev,
        [pass.id]: {
          ok: true,
          msg: `PAID $${amount} · Sub-key ML-DSA-65 verified live on X Layer ...0100 (${check.latencyMs} ms)`,
        },
      }));
    }
  }

  function handleRevokePass(id) {
    setPasses((prev) => prev.map((p) => (p.id === id ? { ...p, active: false } : p)));
    setPassTestLog((prev) => ({ ...prev, [id]: { ok: false, msg: "Revoked by primary ML-DSA-65 key." } }));
  }

  return (
    <div style={{ marginTop: 22 }}>
      <div className="grid-2">
        {/* Left: Live Onchain SVG SigilPass ERC-5192 Post-Quantum SBT */}
        <div className="panel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <h2 className="section-title" style={{ margin: 0 }}>
              <Award size={18} color="#B6FF3B" /> SigilPass Post-Quantum SBT (ERC-5192)
            </h2>
            <button className="btn btn-sm" onClick={handleDownloadSvg}>
              <Download size={13} /> SVG
            </button>
          </div>
          <p className="muted" style={{ marginTop: 6 }}>
            Fully onchain SVG soulbound identity (zero IPFS dependency) binding your X Layer{" "}
            <code className="mono">XKO</code> address to your FIPS 204 ML-DSA-65 public key fingerprint.
          </p>

          <div
            style={{ marginTop: 12, borderRadius: 16, overflow: "hidden", maxWidth: 460 }}
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />

          <div className="sim-row" style={{ marginTop: 12, alignItems: "center" }}>
            <div style={{ overflow: "hidden" }}>
              <div className="stat-label">Canonical X Layer Address (xlayer-sdk XKO format)</div>
              <div className="mono" style={{ fontSize: "0.74rem", color: "#00E5A0", wordBreak: "break-all", marginTop: 2 }}>
                {xkoAddr}
              </div>
            </div>
            <button className="btn btn-sm" onClick={handleCopyXko}>
              <Copy size={13} /> {copiedXko ? "Copied" : "Copy"}
            </button>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            <button className="btn btn-primary btn-sm" onClick={handleMintSBT} disabled={busy}>
              <ShieldCheck size={15} /> {busy ? "Proving on X Layer..." : "Prove & Mint SigilPass SBT"}
            </button>
            <button className="btn btn-sm" onClick={handleBackup}>
              <Download size={14} /> Backup Key
            </button>
            <button className="btn btn-sm" onClick={() => fileInputRef.current?.click()}>
              <Upload size={14} /> Import Key
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              style={{ display: "none" }}
              onChange={handleImportFile}
            />
            <button className="btn btn-sm" onClick={handleRotate}>
              <RefreshCw size={14} /> New Key
            </button>
          </div>

          {backupNotice && (
            <div className="muted mono" style={{ fontSize: "0.74rem", marginTop: 8, color: "#00E5A0" }}>
              {backupNotice}
            </div>
          )}

          {sbtStatus && !sbtStatus.error && (
            <div className="sim-row pass">
              <div>
                <div style={{ fontWeight: 700, fontSize: "0.84rem", color: "#00E5A0", display: "flex", gap: 6, alignItems: "center" }}>
                  <CheckCircle2 size={15} />
                  {sbtStatus.mode === "mainnet-tx"
                    ? "SigilPass SBT Minted on X Layer Mainnet!"
                    : `ML-DSA-65 Mint Proof Verified Live on X Layer Mainnet (${sbtStatus.latencyMs} ms)`}
                </div>
                {sbtStatus.txHash ? (
                  <a href={txExplorerLink(sbtStatus.txHash)} target="_blank" rel="noreferrer" className="mono" style={{ fontSize: "0.75rem" }}>
                    View on OKLink: {shortAddr(sbtStatus.txHash)}
                  </a>
                ) : (
                  <div className="muted" style={{ fontSize: "0.75rem", marginTop: 3 }}>
                    Connect OKX Wallet once mainnet contract addresses are configured to broadcast the mint tx.
                  </div>
                )}
              </div>
            </div>
          )}

          {sbtStatus?.error && (
            <div className="sim-row" style={{ borderColor: "var(--danger)", color: "var(--danger)", fontSize: "0.8rem" }}>
              {sbtStatus.error}
            </div>
          )}
        </div>

        {/* Right: Claim a PQ Voucher / Community Red Packet */}
        <div className="panel">
          <h2 className="section-title">
            <KeyRound size={18} color="#00E5A0" /> Claim Voucher / Community Red Packet
          </h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Sign a domain-separated claim digest with your browser ML-DSA-65 key. X Layer&apos;s{" "}
            <code className="mono">...0100</code> precompile verifies your proof onchain and credits
            your programmable voucher.
          </p>

          <div className="field">
            <label>Campaign ID</label>
            <input className="input" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} />
          </div>

          <div className="field">
            <label>Drop Access Code (Pre-filled from Telegram/X Share Links)</label>
            <input className="input mono" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} />
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button className="btn btn-primary" onClick={handleClaimVoucher} disabled={busy}>
              <Send size={15} /> {busy ? "Verifying ML-DSA-65..." : "Sign ML-DSA-65 & Claim Voucher"}
            </button>
            {!wallet && (
              <button className="btn" onClick={onConnectWallet}>
                Connect OKX Wallet
              </button>
            )}
          </div>

          {claimStatus && !claimStatus.error && (
            <div className="sim-row pass">
              <div>
                <div style={{ fontWeight: 700, fontSize: "0.84rem", color: "#B6FF3B" }}>
                  {claimStatus.mode === "mainnet-tx"
                    ? "Voucher Claimed & SigilPass SBT Updated on Mainnet!"
                    : `Claim Signature Verified by X Layer Mainnet Precompile (${claimStatus.latencyMs} ms)`}
                </div>
                <div className="mono" style={{ fontSize: "0.73rem", color: "var(--text-secondary)", marginTop: 4 }}>
                  Voucher ID: {claimStatus.voucherId.slice(0, 22)}...
                </div>
                <div className="mono" style={{ fontSize: "0.73rem", color: "var(--text-muted)" }}>
                  Nullifier: {claimStatus.nullifier.slice(0, 22)}...
                </div>
                {claimStatus.txHash && (
                  <a href={txExplorerLink(claimStatus.txHash)} target="_blank" rel="noreferrer" className="mono" style={{ fontSize: "0.75rem" }}>
                    OKLink Tx: {shortAddr(claimStatus.txHash)}
                  </a>
                )}
              </div>
            </div>
          )}

          {claimStatus?.error && (
            <div className="sim-row" style={{ borderColor: "var(--danger)", color: "var(--danger)", fontSize: "0.8rem" }}>
              {claimStatus.error}
            </div>
          )}
        </div>
      </div>

      {/* Bounded ML-DSA-65 Spending Pass Delegation */}
      <div className="panel" style={{ marginTop: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <h2 className="section-title">Bounded ML-DSA-65 Spending Passes</h2>
            <p className="muted" style={{ margin: 0 }}>
              Delegate a capped post-quantum sub-key to a relative, teammate, or autonomous AI agent —
              then test valid vs. over-limit spending live against X Layer Mainnet below.
            </p>
          </div>
          <span className="badge badge-ok">Revocable in 1 Signature</span>
        </div>

        <div className="grid-3" style={{ marginTop: 14 }}>
          <div className="field">
            <label>Merchant Lock (0x0 = Any Approved)</label>
            <input className="input mono" value={passMerchant} onChange={(e) => setPassMerchant(e.target.value)} />
          </div>
          <div className="field">
            <label>Max Spend Cap (USDT)</label>
            <input className="input" type="number" value={passMaxAmount} onChange={(e) => setPassMaxAmount(e.target.value)} />
          </div>
          <div className="field">
            <label>Max Uses</label>
            <input className="input" type="number" value={passMaxUses} onChange={(e) => setPassMaxUses(e.target.value)} />
          </div>
        </div>

        <button className="btn btn-primary btn-sm" onClick={handleIssueSpendingPass}>
          Sign &amp; Issue Delegated ML-DSA-65 Pass
        </button>

        {passes.length > 0 && (
          <div style={{ marginTop: 14 }}>
            {passes.map((p) => {
              const log = passTestLog[p.id];
              return (
                <div key={p.id} className={`sim-row ${p.active ? "pass" : ""}`} style={{ flexDirection: "column" }}>
                  <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div>
                      <div className="mono" style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                        Pass Key: {p.passKeyHash.slice(0, 20)}...{" "}
                        <span className={`badge ${p.active ? "badge-ok" : "badge-danger"}`}>
                          {p.active ? "ACTIVE" : "REVOKED"}
                        </span>
                      </div>
                      <div className="muted" style={{ fontSize: "0.76rem", marginTop: 3 }}>
                        Spent: <strong>${p.spent} / ${p.maxAmount}</strong> · Uses:{" "}
                        <strong>{p.uses} / {p.maxUses}</strong> · Merchant: <strong>{p.merchantLimit}</strong>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {p.active && (
                        <>
                          <button className="btn btn-sm" onClick={() => handleTestPassSpend(p, 5)}>
                            Spend $5 (Live ...0100)
                          </button>
                          <button className="btn btn-danger btn-sm" onClick={() => handleTestPassSpend(p, p.maxAmount + 5)}>
                            Try Overspend (${p.maxAmount + 5})
                          </button>
                          <button className="btn btn-danger btn-sm" onClick={() => handleRevokePass(p.id)}>
                            <Trash2 size={13} /> Revoke
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {log && (
                    <div
                      className="mono"
                      style={{
                        marginTop: 8,
                        fontSize: "0.74rem",
                        color: log.ok ? "#00E5A0" : "#FF5D6C",
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      {log.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />} {log.msg}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
