import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { ChartNoAxesColumn, LayoutDashboard, Megaphone, QrCode, ShieldCheck, Store, Ticket, Wallet } from "lucide-react";
import { IDENTITY_KEY, loadOrCreateBrowserIdentity } from "./lib/pq.js";
import { applyLang, k, setLang, t } from "./lib/i18n.js";
import { useLang } from "./lib/useLang.js";
import { accountsMoved, chainMoved, connectWallet, fetchNetworkStatus, shortAddr } from "./lib/xlayer.js";
import { Button, ErrorBoundary, ToastProvider, friendlyError, useToast } from "./components/ui.jsx";
import LiveSimulator from "./components/LiveSimulator.jsx";

// The first screen loads at once. The others are fetched when opened, and right after it's ready.
const SCREENS = {
  claim: () => import("./components/ClaimAndSBT.jsx"),
  pay: () => import("./components/PayScreen.jsx"),
  studio: () => import("./components/CampaignStudio.jsx"),
  till: () => import("./components/MerchantTill.jsx"),
  guardians: () => import("./components/GuardianConsole.jsx"),
  audit: () => import("./components/AuditReport.jsx"),
};
const [ClaimAndSBT, PayScreen, CampaignStudio, MerchantTill, GuardianConsole, AuditReport] = Object.values(SCREENS).map((load) => lazy(load));

const TABS = [
  { id: "overview", label: k("Overview"), icon: LayoutDashboard },
  { id: "claim", label: k("Claim"), icon: Ticket },
  { id: "pay", label: k("Pay"), icon: QrCode },
  { id: "studio", label: k("Studio"), icon: Megaphone },
  { id: "till", label: k("Till"), icon: Store },
  { id: "guardians", label: k("Guardians"), icon: ShieldCheck },
  { id: "audit", label: k("Audit"), icon: ChartNoAxesColumn },
];

function tabFromUrl() {
  const requested = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((tab) => tab.id === requested) ? requested : "overview";
}

applyLang();

function LanguageToggle({ lang }) {
  const next = lang === "zh" ? "en" : "zh";
  return (
    <button
      type="button"
      className="lang"
      lang={next === "zh" ? "zh-CN" : "en"}
      aria-label={next === "zh" ? "切换到中文" : "Switch to English"}
      onClick={() => setLang(next)}
    >
      <span className={lang === "en" ? "is-on" : ""}>EN</span>
      <i aria-hidden="true">/</i>
      <span className={lang === "zh" ? "is-on" : ""}>中文</span>
    </button>
  );
}

function Shell() {
  const toast = useToast();
  const lang = useLang();
  const [tab, setTab] = useState(tabFromUrl);
  // Screens stay mounted once opened, so a half-filled form or a till queue survives navigation.
  const [opened, setOpened] = useState(() => new Set([tabFromUrl()]));
  const [identity, setIdentity] = useState(() => loadOrCreateBrowserIdentity());
  // Guardian keys live in memory only. The studio saves them to a file, never to the browser.
  const [guardianKeys, setGuardianKeys] = useState(null);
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

  // Another tab may replace the key. Using the old one here would sign for a key nobody kept.
  useEffect(() => {
    const onStorage = (e) => e.key === IDENTITY_KEY && e.newValue && setIdentity(loadOrCreateBrowserIdentity());
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // If the account or chain changes in the wallet, ask to connect again rather than guess.
  useEffect(() => {
    const provider = wallet?.provider;
    if (!provider?.on) return undefined;
    const onAccounts = (accounts) => accountsMoved(accounts, wallet.address) && setWallet(null);
    const onChain = (chainId) => chainMoved(chainId) && setWallet(null);
    provider.on("accountsChanged", onAccounts);
    provider.on("chainChanged", onChain);
    return () => {
      provider.removeListener?.("accountsChanged", onAccounts);
      provider.removeListener?.("chainChanged", onChain);
    };
  }, [wallet]);

  // Fetched early, so switching screens is instant and works with no connection.
  useEffect(() => {
    const timer = setTimeout(() => Object.values(SCREENS).forEach((load) => load().catch(() => {})), 2500);
    return () => clearTimeout(timer);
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
      toast(friendlyError(err), "bad");
    } finally {
      setConnecting(false);
    }
  }

  const shared = { wallet, onConnectWallet: handleConnect };
  const screens = {
    overview: <LiveSimulator identity={identity} onNavigate={navigate} />,
    claim: <ClaimAndSBT identity={identity} setIdentity={setIdentity} onNavigate={navigate} {...shared} />,
    pay: <PayScreen identity={identity} onNavigate={navigate} visible={tab === "pay"} {...shared} />,
    studio: <CampaignStudio guardianKeys={guardianKeys} setGuardianKeys={setGuardianKeys} {...shared} />,
    till: <MerchantTill identity={identity} wallet={wallet} visible={tab === "till"} />,
    guardians: <GuardianConsole guardianKeys={guardianKeys} setGuardianKeys={setGuardianKeys} {...shared} />,
    audit: <AuditReport />,
  };

  return (
    <>
      <a className="skip-link" href="#main">
        {t("Skip to content")}
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <button type="button" className="brand" onClick={() => navigate("overview")} aria-label={t("SigilPay overview")}>
            <img src="/logo.svg" alt="" width="34" height="34" />
            <span>SigilPay</span>
          </button>

          <nav className="nav" aria-label={t("Main")}>
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? "page" : undefined}
                onClick={() => navigate(id)}
              >
                <Icon size={20} aria-hidden="true" />
                <span>{t(label)}</span>
              </button>
            ))}
          </nav>

          <div className="topbar-end">
            <span className={`chain ${networkDown ? "chain-down" : ""}`} title={t("Latest block on X Layer Mainnet")}>
              <i aria-hidden="true" />
              {networkDown ? (
                t("Offline")
              ) : (
                <span className="chain-number">{network ? network.blockNumber.toLocaleString("en-US") : "X Layer"}</span>
              )}
            </span>
            <LanguageToggle lang={lang} />
            {wallet ? (
              <span className="wallet" title={wallet.xkoAddress}>
                <Wallet size={16} aria-hidden="true" />
                {shortAddr(wallet.xkoAddress)}
              </span>
            ) : (
              <Button small variant="ink" icon={Wallet} busy={connecting} aria-label={t("Connect wallet")} onClick={handleConnect}>
                {t("Connect")}
              </Button>
            )}
          </div>
        </div>
      </header>

      <main id="main" ref={mainRef} tabIndex={-1}>
        {TABS.filter((item) => opened.has(item.id)).map((item) => (
          <div key={item.id} hidden={item.id !== tab}>
            <ErrorBoundary>
              <Suspense fallback={<div className="page page-loading" role="status" aria-label={t("Loading")} />}>{screens[item.id]}</Suspense>
            </ErrorBoundary>
          </div>
        ))}
      </main>

      <footer className="footer">
        <p>{t("SigilPay, built for the OKX X Layer and Pump.fun Post-Quantum Season.")}</p>
        <p>
          <a href="https://github.com/JahanzaibMohsin9/SigilPay" target="_blank" rel="noreferrer">
            {t("Source code")}
          </a>
          <a href="https://www.oklink.com/x-layer" target="_blank" rel="noreferrer">
            {t("X Layer explorer")}
          </a>
        </p>
      </footer>
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <Shell />
      </ToastProvider>
    </ErrorBoundary>
  );
}
