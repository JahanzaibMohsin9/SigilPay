import React, { useState, useEffect } from "react";
import { Shield, Award, Sparkles, Store, Lock, BarChart3, Wallet } from "lucide-react";
import { loadOrCreateBrowserIdentity } from "./lib/pq.js";
import { fetchNetworkStatus, connectWallet, shortAddr } from "./lib/xlayer.js";
import LiveSimulator from "./components/LiveSimulator.jsx";
import ClaimAndSBT from "./components/ClaimAndSBT.jsx";
import CampaignStudio from "./components/CampaignStudio.jsx";
import MerchantTill from "./components/MerchantTill.jsx";
import GuardianConsole from "./components/GuardianConsole.jsx";
import AuditReport from "./components/AuditReport.jsx";

const TABS = [
  { id: "overview", label: "Live Simulator", icon: Shield },
  { id: "claim", label: "Claim & PQ SBT", icon: Award },
  { id: "studio", label: "Campaign Studio", icon: Sparkles },
  { id: "till", label: "Merchant Till", icon: Store },
  { id: "guardians", label: "Dual-PQ Guardians", icon: Lock },
  { id: "audit", label: "Audit & Judge", icon: BarChart3 },
];

export default function App() {
  const [tab, setTab] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const initial = params.get("tab");
    return TABS.some((t) => t.id === initial) ? initial : "overview";
  });
  const [identity, setIdentity] = useState(() => loadOrCreateBrowserIdentity());
  const [network, setNetwork] = useState(null);
  const [wallet, setWallet] = useState(null);
  const [walletError, setWalletError] = useState("");

  useEffect(() => {
    fetchNetworkStatus().then(setNetwork).catch(() => {});
  }, []);

  async function handleConnect() {
    setWalletError("");
    try {
      const conn = await connectWallet();
      setWallet(conn);
    } catch (err) {
      setWalletError(err.message);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-group" style={{ cursor: "pointer" }} onClick={() => setTab("overview")}>
          <img src="/logo.png" alt="SigilPay logo" className="brand-logo" />
          <div>
            <div className="brand-name">
              SigilPay <span className="brand-tag">X LAYER PQ</span>
            </div>
            <div className="brand-sub">ML-DSA-65 + SLH-DSA Programmable Settlement Rail</div>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="Main navigation">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                className={`nav-tab ${tab === t.id ? "active" : ""}`}
                onClick={() => setTab(t.id)}
              >
                <Icon size={14} /> {t.label}
              </button>
            );
          })}
        </nav>

        <div className="wallet-bar">
          <div className="chain-pill">
            <span className="pulse-dot" />
            {network ? `196 · #${network.blockNumber.toLocaleString()}` : "X Layer 196"}
          </div>
          {wallet ? (
            <div className="chain-pill" style={{ color: "#B6FF3B", borderColor: "var(--border-accent)" }}>
              {wallet.walletName}: {shortAddr(wallet.xkoAddress)}
            </div>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={handleConnect}>
              <Wallet size={14} /> Connect OKX Wallet
            </button>
          )}
        </div>
      </header>

      {walletError && (
        <div className="sim-row" style={{ borderColor: "var(--amber)", color: "var(--amber)", fontSize: "0.82rem" }}>
          {walletError}
        </div>
      )}

      <main>
        {tab === "overview" && <LiveSimulator network={network} onNavigate={setTab} />}
        {tab === "claim" && (
          <ClaimAndSBT
            identity={identity}
            setIdentity={setIdentity}
            wallet={wallet}
            onConnectWallet={handleConnect}
          />
        )}
        {tab === "studio" && <CampaignStudio />}
        {tab === "till" && <MerchantTill identity={identity} />}
        {tab === "guardians" && <GuardianConsole />}
        {tab === "audit" && <AuditReport />}
      </main>

      <footer className="footer">
        <div>
          <strong>SigilPay</strong> · Built from scratch for OKX X Layer × Pump.fun Post-Quantum Season
        </div>
        <div className="mono">
          ML-DSA-65: 0x786C...0100 · SLH-DSA-128s: 0x786C...0101 · Chain ID: 196
        </div>
      </footer>
    </div>
  );
}
