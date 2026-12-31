import React, { useState, useEffect } from "react";
import QRCode from "qrcode";
import { QrCode, WifiOff, CheckCircle2, Layers, Store, ShieldCheck } from "lucide-react";
import { keccak256, toUtf8Bytes, getBytes, parseUnits, formatUnits } from "ethers";
import { signMLDSA65, verifyMLDSA65Local } from "../lib/pq.js";
import { computeRedeemDigest, computeVoucherId } from "../lib/contracts.js";
import { computeCommercialFeeSplit } from "../lib/merkle.js";
import { verifyMLDSA65OnChain, DEPLOYED } from "../lib/xlayer.js";

export default function MerchantTill({ identity }) {
  const [merchantName, setMerchantName] = useState("X Layer Espresso & Mart");
  const [merchantAddr, setMerchantAddr] = useState("0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625");
  const [amountUsdt, setAmountUsdt] = useState("12.50");
  const [offlineMode, setOfflineMode] = useState(true);
  const [bill, setBill] = useState(null);
  const [billQr, setBillQr] = useState("");
  const [signedQueue, setSignedQueue] = useState([]);
  const [settleResult, setSettleResult] = useState(null);
  const [settling, setSettling] = useState(false);

  const feePreview = (() => {
    try {
      const gross = parseUnits(amountUsdt || "0", 6);
      return computeCommercialFeeSplit(gross, 50n);
    } catch {
      return { gross: 0n, fee: 0n, merchantNet: 0n };
    }
  })();

  useEffect(() => {
    if (!bill) {
      setBillQr("");
      return;
    }
    QRCode.toDataURL(JSON.stringify(bill), { width: 170, margin: 1 }).then(setBillQr).catch(() => {});
  }, [bill]);

  function handleCreateBill() {
    const gross = parseUnits(amountUsdt || "0", 6);
    if (gross <= 0n) return;
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const billId = keccak256(toUtf8Bytes(`SIGIL_BILL::${code}::${Date.now()}`));
    const deadline = Math.floor(Date.now() / 1000) + 86400;
    const nextBill = {
      code,
      billId,
      merchantName,
      merchantAddr,
      amount: gross.toString(),
      amountDisplay: amountUsdt,
      nonce: signedQueue.length,
      deadline,
    };
    setBill(nextBill);
    setSettleResult(null);
  }

  function handleCustomerSignOffline() {
    if (!bill) return;
    const voucherId = computeVoucherId(1, identity.fingerprint);
    const vaultAddr = DEPLOYED.vaultAddress || "0x0000000000000000000000000000000000005161";
    const digest = computeRedeemDigest({
      vaultAddress: vaultAddr,
      voucherId,
      merchant: bill.merchantAddr,
      amount: BigInt(bill.amount),
      billId: bill.billId,
      nonce: BigInt(bill.nonce),
      deadline: BigInt(bill.deadline),
    });

    const { signature, signatureHex } = signMLDSA65(digest, identity.secretKey);
    const localVerified = verifyMLDSA65Local(identity.publicKey, signature, digest);

    const split = computeCommercialFeeSplit(BigInt(bill.amount), 50n);
    setSignedQueue((prev) => [
      {
        ...bill,
        voucherId,
        digest,
        publicKey: identity.publicKey,
        signature,
        signatureHex,
        localVerified,
        merchantNet: split.merchantNet,
        fee: split.fee,
        settled: false,
      },
      ...prev,
    ]);
    setBill(null);
  }

  async function handleBatchSettle() {
    const pending = signedQueue.filter((q) => !q.settled);
    if (pending.length === 0) return;
    setSettling(true);
    setSettleResult(null);
    try {
      let verifiedCount = 0;
      let totalGross = 0n;
      let totalNet = 0n;
      let totalFee = 0n;
      let lastLatency = 0;

      for (const item of pending) {
        const res = await verifyMLDSA65OnChain(item.publicKey, item.signature, getBytes(item.digest));
        if (!res.valid) {
          throw new Error(`X Layer precompile rejected offline bill #${item.code}`);
        }
        verifiedCount += 1;
        totalGross += BigInt(item.amount);
        totalNet += item.merchantNet;
        totalFee += item.fee;
        lastLatency = res.latencyMs;
      }

      setSignedQueue((prev) => prev.map((q) => ({ ...q, settled: true })));
      setSettleResult({
        verifiedCount,
        totalGross: formatUnits(totalGross, 6),
        totalNet: formatUnits(totalNet, 6),
        totalFee: formatUnits(totalFee, 6),
        latencyMs: lastLatency,
      });
    } catch (err) {
      setSettleResult({ error: err.message });
    } finally {
      setSettling(false);
    }
  }

  const pendingCount = signedQueue.filter((q) => !q.settled).length;

  return (
    <div style={{ marginTop: 22 }}>
      <div className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 className="section-title">
              <Store size={18} color="#B6FF3B" /> Merchant Till &amp; Offline PQ QR Checkout
            </h2>
            <p className="muted" style={{ margin: 0 }}>
              Accept ML-DSA-65 signed voucher bills even during full network outages, verify
              cryptographically on the shop phone, and batch-settle on X Layer Mainnet in 1 press.
            </p>
          </div>
          <button
            className={`btn btn-sm ${offlineMode ? "btn-primary" : ""}`}
            onClick={() => setOfflineMode((v) => !v)}
          >
            <WifiOff size={14} /> {offlineMode ? "Offline Queue Mode: ON" : "Online Direct Mode"}
          </button>
        </div>

        <div className="grid-2">
          {/* Left: Merchant creates QR bill */}
          <div>
            <div className="field">
              <label>Merchant Name</label>
              <input className="input" value={merchantName} onChange={(e) => setMerchantName(e.target.value)} />
            </div>
            <div className="field">
              <label>Merchant Settlement Address (X Layer)</label>
              <input className="input mono" value={merchantAddr} onChange={(e) => setMerchantAddr(e.target.value)} />
            </div>
            <div className="field">
              <label>Bill Amount (USDT / USDG)</label>
              <input className="input" type="number" step="0.50" value={amountUsdt} onChange={(e) => setAmountUsdt(e.target.value)} />
            </div>

            <div className="sim-row" style={{ marginTop: 4 }}>
              <div className="muted" style={{ fontSize: "0.78rem" }}>
                Merchant Net (99.50%): <strong style={{ color: "#00E5A0" }}>${formatUnits(feePreview.merchantNet, 6)}</strong>
              </div>
              <div className="muted" style={{ fontSize: "0.78rem" }}>
                SigilPay Fee (0.50%): <strong style={{ color: "#B6FF3B" }}>${formatUnits(feePreview.fee, 6)}</strong>
              </div>
            </div>

            <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={handleCreateBill}>
              <QrCode size={16} /> Generate Checkout QR Bill
            </button>
          </div>

          {/* Right: Live Split-View Customer Phone Signing Offline */}
          <div className="panel" style={{ background: "var(--bg-inset)", padding: 18 }}>
            <h3 className="section-title" style={{ fontSize: "0.96rem" }}>
              Customer Phone (Split View) · Offline ML-DSA-65 Signer
            </h3>
            {bill ? (
              <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap", marginTop: 12 }}>
                {billQr && (
                  <div className="qr-frame">
                    <img src={billQr} alt="Bill QR" style={{ width: 140, height: 140, display: "block" }} />
                  </div>
                )}
                <div style={{ flex: 1, minWidth: 180 }}>
                  <span className="badge badge-lime">6-Digit Code: {bill.code}</span>
                  <div style={{ fontSize: "1.35rem", fontWeight: 700, marginTop: 8 }}>
                    ${bill.amountDisplay} USDT
                  </div>
                  <div className="muted" style={{ fontSize: "0.78rem", marginTop: 2 }}>
                    Payee: {bill.merchantName}
                  </div>
                  <div className="muted" style={{ fontSize: "0.72rem", marginTop: 2 }}>
                    Nonce #{bill.nonce} · Valid 24h · Offline ML-DSA-65
                  </div>
                  <button className="btn btn-primary btn-sm" style={{ marginTop: 12 }} onClick={handleCustomerSignOffline}>
                    <ShieldCheck size={14} /> Sign Offline with ML-DSA-65
                  </button>
                </div>
              </div>
            ) : (
              <p className="muted" style={{ marginTop: 14 }}>
                Create a bill on the left to display its QR code and test signing it 100% offline
                with your browser&apos;s FIPS 204 ML-DSA-65 key.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Offline Queue & Batch Mainnet Settlement */}
      <div className="panel" style={{ marginTop: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h3 className="section-title">
              <Layers size={17} color="#00E5A0" /> Offline Verified Queue ({signedQueue.length} Bills)
            </h3>
            <p className="muted" style={{ margin: 0 }}>
              Each bill is verified locally via <code className="mono">@noble/post-quantum</code>{" "}
              offline, then re-verified onchain by X Layer&apos;s <code className="mono">...0100</code>{" "}
              precompile during batch settlement.
            </p>
          </div>
          <button
            className="btn btn-primary btn-sm"
            onClick={handleBatchSettle}
            disabled={pendingCount === 0 || settling}
          >
            {settling ? "Re-verifying on X Layer Mainnet..." : `Batch Settle ${pendingCount} Queued Bill(s)`}
          </button>
        </div>

        {settleResult && !settleResult.error && (
          <div className="sim-row pass">
            <div style={{ fontSize: "0.84rem" }}>
              <strong style={{ color: "#00E5A0" }}>
                Batch Verified Live on X Layer Mainnet ({settleResult.verifiedCount} ML-DSA-65
                signatures · {settleResult.latencyMs} ms RPC)
              </strong>
              <div className="muted" style={{ fontSize: "0.78rem", marginTop: 3 }}>
                Gross: ${settleResult.totalGross} · Merchant Net (99.5%):{" "}
                <strong>${settleResult.totalNet}</strong> · Protocol Fee (0.5%):{" "}
                <strong>${settleResult.totalFee}</strong>
              </div>
            </div>
          </div>
        )}

        {settleResult?.error && (
          <div className="sim-row" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>
            {settleResult.error}
          </div>
        )}

        {signedQueue.length > 0 && (
          <table className="table" style={{ marginTop: 12 }}>
            <thead>
              <tr>
                <th>Bill Code</th>
                <th>Gross</th>
                <th>Merchant Net (99.5%)</th>
                <th>Offline Check</th>
                <th>Mainnet Status</th>
              </tr>
            </thead>
            <tbody>
              {signedQueue.map((item) => (
                <tr key={item.billId}>
                  <td className="mono">#{item.code}</td>
                  <td>${item.amountDisplay}</td>
                  <td style={{ color: "#00E5A0" }}>${formatUnits(item.merchantNet, 6)}</td>
                  <td>
                    <span className="badge badge-ok">
                      <CheckCircle2 size={12} /> {item.localVerified ? "ML-DSA OK" : "BAD"}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${item.settled ? "badge-lime" : "badge-warn"}`}>
                      {item.settled ? "SETTLED (0x01)" : "QUEUED OFFLINE"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
