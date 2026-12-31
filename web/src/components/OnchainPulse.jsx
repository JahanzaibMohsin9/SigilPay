import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { LIVE, loadCampaign, read } from "../lib/live.js";
import { DEPLOYED, addressExplorerLink } from "../lib/xlayer.js";
import { t } from "../lib/i18n.js";

const EVERY_MS = 20_000;
const RETRY_MS = 5_000;
const GIVE_UP_MS = 10_000;

const timeout = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));

async function loadPulse() {
  const [passes, drop] = await Promise.all([read.sbt.totalSupply(), loadCampaign(DEPLOYED.demoCampaignId)]);
  return {
    passes: Number(passes),
    claimed: drop.claimCount,
    left: drop.vouchersLeft,
    payments: drop.redemptionCount,
  };
}

/** What the two contracts say right now. Reads X Layer directly and refreshes while it's on screen. */
export default function OnchainPulse() {
  const strip = useRef(null);
  const [now, setNow] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!LIVE) return undefined;
    let stopped = false;
    let busy = false;
    let timer;
    async function refresh() {
      if (busy) return;
      clearTimeout(timer);
      let wait = EVERY_MS;
      // offsetParent is null while another tab of the app is open.
      if (document.hidden || !strip.current?.offsetParent) {
        timer = setTimeout(refresh, wait);
        return;
      }
      busy = true;
      try {
        const next = await Promise.race([loadPulse(), timeout(GIVE_UP_MS)]);
        if (stopped) return;
        setNow(next);
        setFailed(false);
      } catch {
        // The last figures stay up, without the "live" label.
        if (!stopped) setFailed(true);
        wait = RETRY_MS;
      } finally {
        busy = false;
        if (!stopped) timer = setTimeout(refresh, wait);
      }
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  if (!LIVE) return null;

  const figures = [
    [t("SigilPasses minted"), now?.passes],
    [t("Vouchers claimed"), now?.claimed],
    [t("Vouchers left"), now?.left],
    [t("Payments"), now?.payments],
  ];

  return (
    <section ref={strip} className={`pulse ${failed || !now ? "pulse-stale" : ""}`} aria-label={t("Live figures from X Layer Mainnet")}>
      <div className="pulse-inner">
        <p className="pulse-label">
          <i aria-hidden="true" />
          {failed ? t("Reconnecting to X Layer") : now ? t("Live on X Layer Mainnet") : t("Reading X Layer Mainnet")}
        </p>
        <dl>
          {figures.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              {/* The key restarts the highlight when a figure changes. */}
              <dd key={value ?? "none"}>{value === undefined ? "–" : value.toLocaleString("en-US")}</dd>
            </div>
          ))}
        </dl>
        <a href={addressExplorerLink(DEPLOYED.vaultAddress)} target="_blank" rel="noreferrer">
          {t("See the vault on OKLink")}
          <ArrowUpRight size={15} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
