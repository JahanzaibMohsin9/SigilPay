import React, { useEffect, useRef, useState } from "react";
import { ChartNoAxesColumn, LayoutDashboard, Megaphone, ShieldCheck, Store, Ticket, Wallet } from "lucide-react";
import { loadOrCreateBrowserIdentity } from "./lib/pq.js";
import { fetchNetworkStatus, connectWallet, shortAddr } from "./lib/xlayer.js";
import { Button, ToastProvider, useToast } from "./components/ui.jsx";
import LiveSimulator from "./components/LiveSimulator.jsx";
import ClaimAndSBT from "./components/ClaimAndSBT.jsx";
import CampaignStudio from "./components/CampaignStudio.jsx";
import MerchantTill from "./components/MerchantTill.jsx";
import GuardianConsole from "./components/GuardianConsole.jsx";
import AuditReport from "./components/AuditReport.jsx";

const TABS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "claim", label: "Claim", icon: Ticket },
  { id: "studio", label: "Studio", icon: Megaphone },
  { id: "till", label: "Till", icon: Store },
  { id: "guardians", label: "Guardians", icon: ShieldCheck },
  { id: "audit", label: "Audit", icon: ChartNoAxesColumn },
];

function tabFromUrl() {
  const requested = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((t) => t.id === requested) ? requested : "overview";
}

function Shell() {
  const toast = useToast();
  const [tab, setTab] = useState(tabFromUrl);
  // Screens stay mounted once opened, so a half-filled form or a till queue survives navigation.
  const [opened, setOpened] = useState(() => new Set([tabFromUrl()]));
  const [identity, setIdentity] = useState(() => loadOrCreateBrowserIdentity());
  const [network, setNetwork] = useState(null);
  const [networkDown, setNetworkDown] = useState(false);
  const [wallet, setWallet] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const mainRef = useRef(null);

  useEffect(() => {
    let live = true;
    const refresh = () =>
      fetchNetworkStatus()
        .then((n) => live && (setNetwork(n), setNetworkDown(false)))
        .catch(() => live && setNetworkDown(true));
    refresh();
    const timer = setInterval(() => !document.hidden && refresh(), 30000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  function show(id) {
    setTab(id);
    setOpened((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    const onPop = () => show(tabFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  function navigate(id) {
    if (id !== tab) window.history.pushState(null, "", id === "overview" ? "/" : `/?tab=${id}`);
    show(id);
    mainRef.current?.focus({ preventScroll: true });
  }

  async function handleConnect() {
    setConnecting(true);
    try {
      setWallet(await connectWallet());
    } catch (err) {
      toast(err.message, "bad");
    } finally {
      setConnecting(false);
    }
  }

  const screens = {
    overview: <LiveSimulator identity={identity} onNavigate={navigate} />,
    claim: (
      <ClaimAndSBT identity={identity} setIdentity={setIdentity} wallet={wallet} onConnectWallet={handleConnect} />
    ),
    studio: <CampaignStudio />,
    till: <MerchantTill identity={identity} />,
    guardians: <GuardianConsole />,
    audit: <AuditReport />,
  };

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <button type="button" className="brand" onClick={() => navigate("overview")} aria-label="SigilPay overview">
            <img src="/logo.svg" alt="" width="34" height="34" />
            SigilPay
          </button>

          <nav className="nav" aria-label="Main">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? "page" : undefined}
                onClick={() => navigate(id)}
              >
                <Icon size={20} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          <div className="topbar-end">
            <span className={`chain ${networkDown ? "chain-down" : ""}`} title="X Layer Mainnet, chain 196">
              <i aria-hidden="true" />
              {networkDown ? "Offline" : (
                <>
                  <span className="wide-only">{network ? "Block" : "X Layer"}</span>
                  {network && <span className="chain-number">{network.blockNumber.toLocaleString()}</span>}
                </>
              )}
            </span>
            {wallet ? (
              <span className="wallet" title={wallet.xkoAddress}>
                <Wallet size={16} aria-hidden="true" />
                {shortAddr(wallet.xkoAddress)}
              </span>
            ) : (
              <Button small variant="ink" icon={Wallet} busy={connecting} onClick={handleConnect}>
                <span>
                  Connect<span className="wide-only"> wallet</span>
                </span>
              </Button>
            )}
          </div>
        </div>
      </header>

      <main id="main" ref={mainRef} tabIndex={-1}>
        {TABS.filter((t) => opened.has(t.id)).map((t) => (
          <div key={t.id} hidden={t.id !== tab}>
            {screens[t.id]}
          </div>
        ))}
      </main>

      <footer className="footer">
        <p>SigilPay, built for the OKX X Layer and Pump.fun Post-Quantum Season.</p>
        <p>
          <a href="https://github.com/JahanzaibMohsin9/SigilPay" target="_blank" rel="noreferrer">
            Source code
          </a>
          <a href="https://www.oklink.com/x-layer" target="_blank" rel="noreferrer">
            X Layer explorer
          </a>
        </p>
      </footer>
    </>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}
