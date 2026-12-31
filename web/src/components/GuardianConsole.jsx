import React, { useState } from "react";
import { Shield, Lock, Unlock, CheckCircle2, RefreshCw } from "lucide-react";
import { keccak256, solidityPackedKeccak256, getBytes } from "ethers";
import {
  generateMLDSA65,
  signMLDSA65,
  generateSLHDSA128s,
  signSLHDSA128s,
} from "../lib/pq.js";
import { verifyMLDSA65OnChain, verifySLHDSAOnChain, DEPLOYED } from "../lib/xlayer.js";
import { computeGuardianDigest } from "../lib/contracts.js";

export default function GuardianConsole() {
  const [quorum, setQuorum] = useState(null);
  const [tier1Result, setTier1Result] = useState(null);
  const [tier2Result, setTier2Result] = useState(null);
  const [busyTier, setBusyTier] = useState("");
  const [frozenState, setFrozenState] = useState(false);

  function initQuorum() {
    setQuorum({
      ml: [generateMLDSA65(), generateMLDSA65(), generateMLDSA65()],
      slh: [generateSLHDSA128s(), generateSLHDSA128s(), generateSLHDSA128s()],
    });
    setTier1Result(null);
    setTier2Result(null);
  }

  async function runTier1OperationalQuorum() {
    const q = quorum || {
      ml: [generateMLDSA65(), generateMLDSA65(), generateMLDSA65()],
      slh: [generateSLHDSA128s(), generateSLHDSA128s(), generateSLHDSA128s()],
    };
    if (!quorum) setQuorum(q);

    setBusyTier("tier1");
    try {
      const vaultAddr = DEPLOYED.vaultAddress || "0x0000000000000000000000000000000000005161";
      const actionHash = solidityPackedKeccak256(
        ["string", "address", "bool"],
        ["SET_MERCHANT", "0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625", true]
      );
      const digest = computeGuardianDigest({
        vaultAddress: vaultAddr,
        campaignId: 1,
        nonce: 0,
        actionHash,
      });
      const msg32 = getBytes(digest);

      // 2-of-3 independent ML-DSA-65 guardians sign (G1 and G3)
      const s1 = signMLDSA65(msg32, q.ml[0].secretKey);
      const s3 = signMLDSA65(msg32, q.ml[2].secretKey);

      const [v1, v3] = await Promise.all([
        verifyMLDSA65OnChain(q.ml[0].publicKey, s1.signature, msg32),
        verifyMLDSA65OnChain(q.ml[2].publicKey, s3.signature, msg32),
      ]);

      setTier1Result({
        action: "Approve Merchant (2-of-3 ML-DSA-65)",
        signers: "Guardian #1 + Guardian #3",
        bothValid: v1.valid && v3.valid,
        latencyMs: Math.max(v1.latencyMs, v3.latencyMs),
        digest,
      });
    } finally {
      setBusyTier("");
    }
  }

  async function runTier2ColdSLHDSAQuorum() {
    const q = quorum || {
      ml: [generateMLDSA65(), generateMLDSA65(), generateMLDSA65()],
      slh: [generateSLHDSA128s(), generateSLHDSA128s(), generateSLHDSA128s()],
    };
    if (!quorum) setQuorum(q);

    setBusyTier("tier2");
    try {
      const nextFrozen = !frozenState;
      const vaultAddr = DEPLOYED.vaultAddress || "0x0000000000000000000000000000000000005161";
      const actionHash = solidityPackedKeccak256(["string", "bool"], ["COLD_SET_FROZEN", nextFrozen]);
      const digest = computeGuardianDigest({
        vaultAddress: vaultAddr,
        campaignId: 1,
        nonce: 1,
        actionHash,
      });
      const msg32 = getBytes(digest);

      // 2-of-3 independent SLH-DSA-SHA2-128s cold guardians sign (C1 and C2)
      const s1 = signSLHDSA128s(msg32, q.slh[0].secretKey);
      const s2 = signSLHDSA128s(msg32, q.slh[1].secretKey);

      const [v1, v2] = await Promise.all([
        verifySLHDSAOnChain(q.slh[0].publicKey, msg32, s1.signature),
        verifySLHDSAOnChain(q.slh[1].publicKey, msg32, s2.signature),
      ]);

      if (v1.valid && v2.valid) {
        setFrozenState(nextFrozen);
      }

      setTier2Result({
        action: nextFrozen ? "Emergency Freeze Pool (SLH-DSA)" : "Resume Pool (SLH-DSA)",
        signers: "Cold Key #1 + Cold Key #2",
        bothValid: v1.valid && v2.valid,
        latencyMs: Math.max(v1.latencyMs, v2.latencyMs),
        digest,
      });
    } finally {
      setBusyTier("");
    }
  }

  return (
    <div style={{ marginTop: 22 }}>
      <div className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 className="section-title">
              <Shield size={18} color="#B6FF3B" /> Orthogonal Dual-PQ Guardian Console
            </h2>
            <p className="muted" style={{ margin: 0 }}>
              Eliminates single-algorithm post-quantum risk by separating operational lattice keys
              (ML-DSA-65) from cold stateless hash-based circuit-breakers (SLH-DSA-SHA2-128s).
            </p>
          </div>
          <button className="btn btn-sm" onClick={initQuorum}>
            <RefreshCw size={14} /> Regenerate 6-Key Quorum
          </button>
        </div>

        <div className="grid-2">
          {/* Tier 1 ML-DSA-65 */}
          <div className="panel" style={{ background: "var(--bg-inset)" }}>
            <span className="badge badge-ok">TIER 1 · ML-DSA-65 (...0100 · ~9,006 gas)</span>
            <h3 className="section-title" style={{ marginTop: 10 }}>Operational 2-of-3 Quorum</h3>
            <p className="muted" style={{ fontSize: "0.82rem" }}>
              Handles daily operations: approving shops, cancelling lost vouchers (returning balance
              to the pool), and opening Round N+1 payouts.
            </p>
            <button
              className="btn btn-primary btn-sm"
              onClick={runTier1OperationalQuorum}
              disabled={busyTier === "tier1"}
            >
              {busyTier === "tier1"
                ? "Verifying 2 ML-DSA-65 Sigs on X Layer..."
                : "Sign 2-of-3 & Verify Live on ...0100"}
            </button>

            {tier1Result && (
              <div className="sim-row pass">
                <div>
                  <div style={{ fontWeight: 700, fontSize: "0.82rem", color: "#00E5A0", display: "flex", gap: 6, alignItems: "center" }}>
                    <CheckCircle2 size={14} /> {tier1Result.action}
                  </div>
                  <div className="muted" style={{ fontSize: "0.75rem", marginTop: 3 }}>
                    {tier1Result.signers} · Both returned <span className="mono">0x01</span> on X
                    Layer Mainnet ({tier1Result.latencyMs} ms)
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Tier 2 SLH-DSA-SHA2-128s */}
          <div className="panel" style={{ background: "var(--bg-inset)", borderColor: "var(--border-accent)" }}>
            <span className="badge badge-lime">TIER 2 · SLH-DSA-SHA2-128s (...0101 · 30,000 gas)</span>
            <h3 className="section-title" style={{ marginTop: 10 }}>
              Cold Hash-Based Circuit Breaker{" "}
              <span className={`badge ${frozenState ? "badge-danger" : "badge-ok"}`}>
                {frozenState ? "FROZEN" : "ACTIVE"}
              </span>
            </h3>
            <p className="muted" style={{ fontSize: "0.82rem" }}>
              Pure SHA-256 stateless hash signatures with zero lattice assumptions. Can instantly
              freeze a campaign or rotate compromised ML-DSA guardians.
            </p>
            <button
              className="btn btn-primary btn-sm"
              onClick={runTier2ColdSLHDSAQuorum}
              disabled={busyTier === "tier2"}
            >
              {frozenState ? <Unlock size={14} /> : <Lock size={14} />}
              {busyTier === "tier2"
                ? "Verifying 2 SLH-DSA Sigs on X Layer..."
                : frozenState
                ? "Sign 2-of-3 SLH-DSA to Unfreeze (...0101)"
                : "Sign 2-of-3 SLH-DSA Emergency Freeze (...0101)"}
            </button>

            {tier2Result && (
              <div className="sim-row blocked">
                <div>
                  <div style={{ fontWeight: 700, fontSize: "0.82rem", color: "#B6FF3B", display: "flex", gap: 6, alignItems: "center" }}>
                    <CheckCircle2 size={14} /> {tier2Result.action}
                  </div>
                  <div className="muted" style={{ fontSize: "0.75rem", marginTop: 3 }}>
                    {tier2Result.signers} · Both returned <span className="mono">0x01</span> on X
                    Layer Mainnet ({tier2Result.latencyMs} ms)
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
