import React, { useState, useMemo, useEffect } from "react";
import QRCode from "qrcode";
import { Sparkles, Users, AlertTriangle, CheckCircle2, Copy, Shield, Printer, Share2 } from "lucide-react";
import { parseAndAuditRoster } from "../lib/merkle.js";
import { generateMLDSA65, generateSLHDSA128s } from "../lib/pq.js";

const SAMPLE_ROSTER = `Name,ID,Contact
Amina Hassan,KOL-101,@amina_xlayer
Amna Hassan,KOL-102,@amna_dev
Carlos Rivera,KOL-101,@carlos_okx
Lin Wei,KOL-104,@amina_xlayer
Priya Patel,KOL-105,@priya_builder
David Kim,KOL-106,@dkim_pump`;

export default function CampaignStudio() {
  const [mode, setMode] = useState("private-merkle");
  const [title, setTitle] = useState("X Layer Post-Quantum Community Rebate");
  const [asset, setAsset] = useState("OKB");
  const [voucherAmount, setVoucherAmount] = useState("0.05");
  const [accessCode, setAccessCode] = useState("XLAYERPQ");
  const [openMerchants, setOpenMerchants] = useState(false);
  const [rosterCsv, setRosterCsv] = useState(SAMPLE_ROSTER);
  const [guardians, setGuardians] = useState(null);
  const [copied, setCopied] = useState(false);
  const [cardQrs, setCardQrs] = useState({});

  const rosterAudit = useMemo(() => parseAndAuditRoster(rosterCsv, 1, 1), [rosterCsv]);
  const origin = typeof window !== "undefined" ? window.location.origin : "https://sigilpay.vercel.app";
  const shareLink = `${origin}/?tab=claim&campaign=1&code=${encodeURIComponent(accessCode)}`;

  useEffect(() => {
    if (mode !== "private-merkle") return;
    let active = true;
    Promise.all(
      rosterAudit.recipients.slice(0, 4).map(async (r) => {
        const url = `${origin}/?tab=claim&campaign=1&code=${r.secret}`;
        const dataUrl = await QRCode.toDataURL(url, { width: 112, margin: 1 });
        return [r.leaf, dataUrl];
      })
    )
      .then((entries) => {
        if (active) setCardQrs(Object.fromEntries(entries));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [rosterAudit, mode, origin]);

  function handleGenerateDualGuardians() {
    const ml = [generateMLDSA65(), generateMLDSA65(), generateMLDSA65()];
    const slh = [generateSLHDSA128s(), generateSLHDSA128s(), generateSLHDSA128s()];
    setGuardians({ ml, slh });
  }

  function copyLink() {
    navigator.clipboard?.writeText(shareLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  const telegramShareUrl = `https://t.me/share/url?url=${encodeURIComponent(shareLink)}&text=${encodeURIComponent(
    `Claim a post-quantum ${voucherAmount} ${asset} voucher + free ERC-5192 SigilPass PQ SBT on X Layer Mainnet (code: ${accessCode}):`
  )}`;

  const xShareUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(
    `Just launched "${title}" on @XLayerOfficial with SigilPay! Claim a quantum-proof ${voucherAmount} ${asset} voucher + ERC-5192 SigilPass SBT (verified by ML-DSA-65 precompile): ${shareLink}`
  )}`;

  return (
    <div style={{ marginTop: 22 }}>
      <div className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 className="section-title">
              <Sparkles size={18} color="#B6FF3B" /> Campaign &amp; Community Drop Studio
            </h2>
            <p className="muted" style={{ margin: 0 }}>
              Launch private Merkle payroll/rebates (names stay 100% in your browser) or viral
              Telegram/X Post-Quantum Red Packets in OKB, USDT, USDG, or Pump.fun ERC-20 tokens.
            </p>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              className={`btn btn-sm ${mode === "private-merkle" ? "btn-primary" : ""}`}
              onClick={() => setMode("private-merkle")}
            >
              Private Merkle List
            </button>
            <button
              className={`btn btn-sm ${mode === "open-drop" ? "btn-primary" : ""}`}
              onClick={() => setMode("open-drop")}
            >
              Public Red Packet Drop
            </button>
          </div>
        </div>

        <div className="grid-2">
          <div>
            <div className="field">
              <label>Campaign Title</label>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>

            <div className="grid-2" style={{ marginTop: 0 }}>
              <div className="field">
                <label>Settlement Asset</label>
                <select className="select" value={asset} onChange={(e) => setAsset(e.target.value)}>
                  <option value="OKB">Native OKB (X Layer)</option>
                  <option value="USDT">USDT (X Layer ERC-20)</option>
                  <option value="USDG">USDG (OKX Global Dollar)</option>
                  <option value="CUSTOM">Custom Pump.fun / ERC-20</option>
                </select>
              </div>
              <div className="field">
                <label>Voucher Face Value ({asset})</label>
                <input className="input" value={voucherAmount} onChange={(e) => setVoucherAmount(e.target.value)} />
              </div>
            </div>

            <div className="field">
              <label>Merchant Restriction Policy</label>
              <select
                className="select"
                value={openMerchants ? "open" : "allowlist"}
                onChange={(e) => setOpenMerchants(e.target.value === "open")}
              >
                <option value="allowlist">Approved Merchant Allowlist Only (Anti-Dump / Rebate Mode)</option>
                <option value="open">Open Settlement (Any Merchant / Red Packet Mode)</option>
              </select>
            </div>

            {mode === "open-drop" && (
              <div className="field">
                <label>Telegram / X Drop Access Code</label>
                <input className="input mono" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} />
              </div>
            )}

            <div className="sim-row pass" style={{ flexDirection: "column" }}>
              <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div className="stat-label">Shareable Claim Link (Pre-fills Claim &amp; SBT Flow)</div>
                <button className="btn btn-sm" onClick={copyLink}>
                  <Copy size={13} /> {copied ? "Copied!" : "Copy Link"}
                </button>
              </div>
              <div className="mono" style={{ fontSize: "0.73rem", marginTop: 4, wordBreak: "break-all", color: "#00E5A0" }}>
                {shareLink}
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                <a className="btn btn-sm" href={telegramShareUrl} target="_blank" rel="noreferrer">
                  <Share2 size={13} /> Drop in Telegram
                </a>
                <a className="btn btn-sm" href={xShareUrl} target="_blank" rel="noreferrer">
                  <Share2 size={13} /> Post on X
                </a>
              </div>
            </div>
          </div>

          {/* Right: Private Roster Privacy & Duplicate Auditor */}
          <div>
            {mode === "private-merkle" ? (
              <>
                <div className="field">
                  <label>
                    <Users size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
                    Recipient CSV (Processed 100% Locally — Zero PII Sent Onchain)
                  </label>
                  <textarea
                    className="textarea"
                    rows={6}
                    value={rosterCsv}
                    onChange={(e) => setRosterCsv(e.target.value)}
                  />
                </div>

                <div className="sim-row pass" style={{ marginTop: 8 }}>
                  <div>
                    <div className="stat-label">Onchain 32-Byte Merkle Commitment</div>
                    <div className="mono" style={{ fontSize: "0.73rem", color: "#B6FF3B", marginTop: 3, wordBreak: "break-all" }}>
                      {rosterAudit.merkleRoot}
                    </div>
                    <div className="muted" style={{ fontSize: "0.74rem", marginTop: 4 }}>
                      {rosterAudit.totalCount} recipients compiled · 0 names or handles touch X Layer
                    </div>
                  </div>
                </div>

                {rosterAudit.warnings.length > 0 && (
                  <div className="sim-row" style={{ borderColor: "var(--amber)", flexDirection: "column" }}>
                    <div style={{ color: "var(--amber)", fontWeight: 700, fontSize: "0.8rem", display: "flex", gap: 6, alignItems: "center" }}>
                      <AlertTriangle size={14} /> Local Anti-Duplicate Audit Flagged {rosterAudit.warnings.length} Rows
                    </div>
                    {rosterAudit.warnings.map((w) => (
                      <div key={w.rowIndex} className="muted" style={{ fontSize: "0.75rem", marginTop: 3 }}>
                        <strong>{w.name}</strong> ({w.refId}): {w.messages.join("; ")}
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="sim-row pass" style={{ marginTop: 0, flexDirection: "column" }}>
                <strong style={{ color: "#B6FF3B", fontSize: "0.9rem" }}>Public Post-Quantum Red Packet Mode</strong>
                <p className="muted" style={{ fontSize: "0.82rem", margin: "6px 0 0" }}>
                  No Merkle list required. Every claimer binds a unique ML-DSA-65 public key
                  fingerprint (1 claim per PQ key), verifies against X Layer&apos;s{" "}
                  <code className="mono">...0100</code> precompile, and auto-mints their{" "}
                  <strong>SigilPass PQ SBT</strong>.
                </p>
                <div className="muted" style={{ fontSize: "0.78rem", marginTop: 8 }}>
                  Unclaimed OKB / USDT automatically returns to co-sponsors in exact dust-free shares
                  after campaign expiry.
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Printable Private QR Voucher Cards */}
      {mode === "private-merkle" && rosterAudit.recipients.length > 0 && (
        <div className="panel" style={{ marginTop: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div>
              <h3 className="section-title">
                <Printer size={17} color="#B6FF3B" /> Printable Zero-PII QR Voucher Cards (Preview 4 of {rosterAudit.totalCount})
              </h3>
              <p className="muted" style={{ margin: 0 }}>
                Hand out printed cards or private links for users without smartphones — only the
                Merkle nullifier proof hits X Layer.
              </p>
            </div>
            <button className="btn btn-sm" onClick={() => window.print()}>
              <Printer size={13} /> Print Cards
            </button>
          </div>
          <div className="grid-2" style={{ marginTop: 12 }}>
            {rosterAudit.recipients.slice(0, 4).map((r) => (
              <div key={r.leaf} className="sim-row pass" style={{ marginTop: 0, alignItems: "center" }}>
                {cardQrs[r.leaf] && (
                  <div className="qr-frame" style={{ padding: 6 }}>
                    <img src={cardQrs[r.leaf]} alt={`QR for ${r.name}`} style={{ width: 88, height: 88, display: "block" }} />
                  </div>
                )}
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: "0.86rem" }}>
                    {r.name} <span className="badge badge-lime">{voucherAmount} {asset}</span>
                  </div>
                  <div className="mono" style={{ fontSize: "0.72rem", color: "#00E5A0", marginTop: 4 }}>
                    Claim Secret: {r.secret}
                  </div>
                  <div className="mono" style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginTop: 2 }}>
                    Nullifier: {r.nullifier.slice(0, 18)}... · Proof depth: {r.proof.length}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Dual-PQ Guardian Setup */}
      <div className="panel" style={{ marginTop: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h3 className="section-title">
              <Shield size={17} color="#00E5A0" /> Orthogonal Dual-PQ Guardian Quorum (2-of-3)
            </h3>
            <p className="muted" style={{ margin: 0 }}>
              Only 32-byte key fingerprints are stored onchain (saving 98% storage), while full
              ML-DSA-65 &amp; SLH-DSA keys verify actions natively on X Layer.
            </p>
          </div>
          <button className="btn btn-primary btn-sm" onClick={handleGenerateDualGuardians}>
            Generate 3 ML-DSA-65 + 3 SLH-DSA Guardians
          </button>
        </div>

        {guardians && (
          <div className="grid-2" style={{ marginTop: 14 }}>
            <div className="sim-row pass" style={{ flexDirection: "column", marginTop: 0 }}>
              <div style={{ fontWeight: 700, fontSize: "0.82rem", color: "#00E5A0", display: "flex", alignItems: "center", gap: 6 }}>
                <CheckCircle2 size={14} /> Tier 1: ML-DSA-65 Operational Quorum (...0100)
              </div>
              {guardians.ml.map((g, idx) => (
                <div key={g.fingerprint} className="mono" style={{ fontSize: "0.72rem", marginTop: 4, color: "var(--text-secondary)" }}>
                  G{idx + 1}: {g.fingerprint.slice(0, 28)}...
                </div>
              ))}
            </div>
            <div className="sim-row blocked" style={{ flexDirection: "column", marginTop: 0 }}>
              <div style={{ fontWeight: 700, fontSize: "0.82rem", color: "#B6FF3B", display: "flex", alignItems: "center", gap: 6 }}>
                <CheckCircle2 size={14} /> Tier 2: SLH-DSA-SHA2-128s Cold Quorum (...0101)
              </div>
              {guardians.slh.map((g, idx) => (
                <div key={g.fingerprint} className="mono" style={{ fontSize: "0.72rem", marginTop: 4, color: "var(--text-secondary)" }}>
                  C{idx + 1}: {g.fingerprint.slice(0, 28)}...
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
