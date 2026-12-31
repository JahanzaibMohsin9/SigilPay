import { ArrowDown, ArrowUpRight } from "lucide-react";
import { LIVE, loadCampaign, read } from "../lib/live.js";
import { useOnScreen } from "../lib/useOnScreen.js";
import { DEPLOYED, addressExplorerLink } from "../lib/xlayer.js";
import { t } from "../lib/i18n.js";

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
export default function OnchainPulse({ onShowWall }) {
  const { ref, data: now, failed } = useOnScreen(loadPulse, 20_000, { on: LIVE });
  if (!LIVE) return null;

  const figures = [
    [t("SigilPasses minted"), now?.passes],
    [t("Vouchers claimed"), now?.claimed],
    [t("Vouchers left"), now?.left],
    [t("Payments"), now?.payments],
  ];

  return (
    <section
      ref={ref}
      className={`pulse ${failed || !now ? "pulse-stale" : ""}`}
      aria-label={t("Live figures from X Layer Mainnet")}
    >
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
        <div className="pulse-links">
          <button type="button" onClick={onShowWall}>
            {t("See the wall")}
            <ArrowDown size={15} aria-hidden="true" />
          </button>
          <a href={addressExplorerLink(DEPLOYED.vaultAddress)} target="_blank" rel="noreferrer">
            {t("Vault on OKLink")}
            <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
