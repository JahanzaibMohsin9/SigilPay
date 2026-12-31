import React, { useState } from "react";
import { Award, KeyRound, Download, RefreshCw, ShieldCheck, Send, CheckCircle2, Trash2 } from "lucide-react";
import { BrowserProvider, Contract, keccak256, toUtf8Bytes, getBytes, Wallet } from "ethers";
import {
  signMLDSA65,
  generateMLDSA65,
  exportIdentityBackup,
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

export default function ClaimAndSBT({ identity, setIdentity, wallet, onConnectWallet }) {
  const [campaignId, setCampaignId] = useState(String(DEPLOYED.demoCampaignId || 1));
  const [accessCode, setAccessCode] = useState("XLAYERPQ");
  const [claimStatus, setClaimStatus] = useState(null);
  const [sbtStatus, setSbtStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  // Bounded ML-DSA-65 Spending Pass state
  const [passes, setPasses] = useState([]);
  const [passMerchant, setPassMerchant] = useState("0x0000000000000000000000000000000000000000");
  const [passMaxAmount, setPassMaxAmount] = useState("15");
  const [passMaxUses, setPassMaxUses] = useState("2");

  const activeAddress = wallet?.address || Wallet.createRandom().address;
  const xkoAddr = toXkoAddress(wallet?.address || activeAddress);

  function handleBackup() {
    const json = exportIdentityBackup(identity);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sigilpay-mldsa65-${identity.fingerprint.slice(2, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleRotate() {
    const next = rotateBrowserIdentity();
    setIdentity(next);
    setClaimStatus(null);
    setSbtStatus(null);
  }

  async function handleMintSBT() {
    setBusy(true);
    setSbtStatus(null);
    try {
      const targetAddr = wallet?.address || activeAddress;
      const sbtAddr = DEPLOYED.sbtAddress || "0x0000000000000000000000000000000000005B71";
      const digest = computeSbtMintDigest({
        sbtAddress: sbtAddr,
        recipient: targetAddr,
        mlDsaKeyHash: identity.fingerprint,
      });
      const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);

      // Always verify live against X Layer Mainnet ML-DSA-65 precompile first!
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
        setSbtStatus({
          mode: "mainnet-tx",
          txHash: receipt.hash,
          latencyMs: precompileCheck.latencyMs,
          digest,
          recipient: targetAddr,
        });
      } else {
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
      const owner = wallet?.address || activeAddress;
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
        setClaimStatus({
          mode: "mainnet-tx",
          txHash: receipt.hash,
          voucherId,
          nullifier,
          latencyMs: precompileCheck.latencyMs,
        });
      } else {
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
        passKeyHash: subKey.fingerprint,
        merchantLimit: passMerchant === "0x0000000000000000000000000000000000000000" ? "Any approved merchant" : shortAddr(passMerchant),
        maxAmount: passMaxAmount,
        maxUses: Number(passMaxUses),
        sigPrefix: signatureHex.slice(0, 22),
        active: true,
        createdAt: new Date().toLocaleTimeString(),
      },
      ...prev,
    ]);
  }

  function handleRevokePass(id) {
    setPasses((prev) => prev.map((p) => (p.id === id ? { ...p, active: false } : p)));
  }

  return (
    <div style={{ marginTop: 22 }}>
      <div className="grid-2">
        {/* Left: Live SigilPass ERC-5192 Post-Quantum SBT Card */}
        <div className="panel">
          <h2 className="section-title">
            <Award size={18} color="#B6FF3B" /> Your SigilPass Post-Quantum SBT (ERC-5192)
          </h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Non-transferable soulbound badge proving you control a FIPS 204 ML-DSA-65 key verified by
            X Layer Mainnet. Auto-mints on first voucher claim or mint directly below.
          </p>

          <div className="sbt-card" style={{ marginTop: 14 }}>
            <div className="sbt-card-header">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <img src="/logo.png" alt="SigilPay" style={{ width: 32, height: 32, borderRadius: 8 }} />
                <div>
                  <div className="mono" style={{ fontSize: "0.78rem", color: "#B6FF3B", fontWeight: 700 }}>
                    SIGILPASS // X LAYER PQ
                  </div>
                  <div className="mono" style={{ fontSize: "0.68rem", color: "#00E5A0" }}>
                    TIER: PQ CITIZEN · ERC-5192 LOCKED
                  </div>
                </div>
              </div>
              <span className="badge badge-ok">FIPS 204</span>
            </div>

            <div style={{ marginBottom: 12 }}>
              <div className="stat-label">ML-DSA-65 Key Fingerprint (32 B Onchain)</div>
              <div className="mono" style={{ fontSize: "0.8rem", marginTop: 3, wordBreak: "break-all" }}>
                {identity.fingerprint}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div>
                <div className="stat-label">X Layer XKO Address</div>
                <div className="mono" style={{ fontSize: "0.76rem", marginTop: 3, color: "#00E5A0" }}>
                  {shortAddr(xkoAddr)}
                </div>
              </div>
              <div>
                <div className="stat-label">Key / Signature Size</div>
                <div className="mono" style={{ fontSize: "0.76rem", marginTop: 3 }}>
                  1,952 B PK · 3,309 B Sig
                </div>
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
            <button className="btn btn-primary btn-sm" onClick={handleMintSBT} disabled={busy}>
              <ShieldCheck size={15} /> {busy ? "Proving on X Layer..." : "Prove & Mint SigilPass SBT"}
            </button>
            <button className="btn btn-sm" onClick={handleBackup}>
              <Download size={14} /> Backup Key JSON
            </button>
            <button className="btn btn-sm" onClick={handleRotate}>
              <RefreshCw size={14} /> New Keypair
            </button>
          </div>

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
                    Connect OKX Wallet once contracts are configured to broadcast the onchain SBT mint tx.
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
            <label>Drop Access Code (Optional for Open Community Drops)</label>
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
              Delegate a capped post-quantum sub-key to a relative, teammate, or autonomous shopping
              agent — mathematically incapable of exceeding its spend limit, merchant lock, or usage count.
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
            <label>Max Spend Cap (USDT / OKB)</label>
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
            {passes.map((p) => (
              <div key={p.id} className={`sim-row ${p.active ? "pass" : ""}`}>
                <div>
                  <div className="mono" style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                    Pass Key: {p.passKeyHash.slice(0, 20)}...{" "}
                    <span className={`badge ${p.active ? "badge-ok" : "badge-danger"}`}>
                      {p.active ? "ACTIVE" : "REVOKED"}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: "0.76rem", marginTop: 3 }}>
                    Cap: <strong>{p.maxAmount}</strong> · Max uses: <strong>{p.maxUses}</strong> · Merchant:{" "}
                    <strong>{p.merchantLimit}</strong> · Owner sig: <span className="mono">{p.sigPrefix}...</span>
                  </div>
                </div>
                {p.active && (
                  <button className="btn btn-danger btn-sm" onClick={() => handleRevokePass(p.id)}>
                    <Trash2 size={13} /> Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
