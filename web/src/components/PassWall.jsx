import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { LIVE, amountText } from "../lib/live.js";
import { findMint, knownMints, loadWall, paymentWatcher } from "../lib/activity.js";
import { useOnScreen } from "../lib/useOnScreen.js";
import { DEPLOYED, addressExplorerLink, txExplorerLink } from "../lib/xlayer.js";
import { getLang, k, t } from "../lib/i18n.js";
import { Notice, SectionHead, Sigil, Tag, pause, shortHash } from "./ui.jsx";

const FEED_SIZE = 7;
const TIER_NAMES = { Citizen: k("Citizen"), "Verified merchant": k("Verified merchant"), Guardian: k("Guardian") };
const UNITS = [
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
];

function ago(unix) {
  const seconds = Math.max(0, Date.now() / 1000 - unix);
  const [unit, size] = UNITS.find(([, s]) => seconds >= s) || UNITS[2];
  const format = new Intl.RelativeTimeFormat(getLang() === "zh" ? "zh-CN" : "en", { numeric: "auto" });
  return format.format(-Math.floor(seconds / size), unit);
}

const mintLink = (pass, hash) =>
  hash ? txExplorerLink(hash) : addressExplorerLink(pass.owner || DEPLOYED.sbtAddress);

/** Every recent SigilPass and shop payment, read from X Layer while this is on screen. */
export default function PassWall({ fingerprint, onClaim }) {
  const [watch] = useState(paymentWatcher);
  const [mints, setMints] = useState(knownMints);
  const wall = useOnScreen(loadWall, 20_000, { on: LIVE });
  const feed = useOnScreen(watch, 20_000, { on: LIVE });
  const passes = wall.data?.passes;
  const head = feed.data?.head;

  // Mint transactions are looked up one by one, because X Layer limits event queries.
  const missing = (passes || []).filter((p) => !mints[p.id]);
  const [tried, setTried] = useState(() => new Set());
  const target = missing.find((p) => !tried.has(p.id));
  useEffect(() => {
    if (!target || !head) return undefined;
    let stopped = false;
    (async () => {
      await findMint(target, head).catch(() => "");
      await pause(300);
      if (stopped) return;
      setTried((prev) => new Set(prev).add(target.id));
      setMints({ ...knownMints() });
    })();
    return () => {
      stopped = true;
    };
    // Only the next pass to look up matters here, not every refresh of the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.id, Boolean(head)]);

  const events = useMemo(() => {
    const minted = (passes || []).map((p) => ({ key: `pass-${p.id}`, at: p.mintedAt, pass: p }));
    return [...(feed.data?.payments || []), ...minted].sort((a, b) => b.at - a.at).slice(0, FEED_SIZE);
  }, [passes, feed.data]);

  if (!LIVE) return null;
  const total = wall.data?.total ?? 0;
  const holdsOne = passes?.some((p) => p.keyHash === fingerprint);

  return (
    <section className="section" id="wall" ref={wall.ref}>
      <SectionHead title={t("Recent mainnet activity")}>
        {t("Each SigilPass has its own pattern, drawn from its key. This list comes straight from X Layer.")}
      </SectionHead>

      {!passes && wall.failed && (
        <Notice tone="info" title={t("X Layer isn't answering")}>
          {t("Trying again. The passes are still on the chain.")}
        </Notice>
      )}

      <div className="wall-layout">
        <ul className="wall" aria-busy={!passes}>
          {passes && !holdsOne && (
            <li className="wall-yours">
              <button type="button" onClick={onClaim}>
                <Plus size={26} aria-hidden="true" />
                <strong>{t("Get No. {number}", { number: total + 1 })}</strong>
                <span>{t("Claim a voucher, no wallet needed")}</span>
              </button>
            </li>
          )}
          {passes
            ? passes.map((p) => (
                <li key={p.id} className={p.tier === "Guardian" ? "wall-blue" : ""}>
                  <a href={mintLink(p, mints[p.id])} target="_blank" rel="noreferrer">
                    <Sigil hash={p.keyHash} size={132} tone={p.tier === "Guardian" ? "blue" : "green"} />
                    <span className="wall-number">
                      <strong>{t("No. {number}", { number: p.id })}</strong>
                      {p.keyHash === fingerprint && <Tag tone="green">{t("Yours")}</Tag>}
                    </span>
                    <span className="hash">{shortHash(p.keyHash, 8, 4)}</span>
                    <span className="wall-facts">
                      <span>{t(TIER_NAMES[p.tier])}</span>
                      <span>{t("{count} verified", { count: p.txCount })}</span>
                    </span>
                    <span className="wall-link">
                      {mints[p.id] ? t("Mint on OKLink") : t("Owner on OKLink")}
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </span>
                  </a>
                </li>
              ))
            : Array.from({ length: 4 }, (_, i) => <li key={i} className="wall-empty" />)}
        </ul>

        <div className="feed" ref={feed.ref}>
          <h3>{t("Latest")}</h3>
          <ol>
            {events.map((e) => {
              const hash = e.hash || mints[e.pass.id];
              const what = e.pass
                ? t("SigilPass No. {number} minted", { number: e.pass.id })
                : e.campaignId === BigInt(DEPLOYED.demoCampaignId)
                  ? t("{amount} OKB paid to a shop", { amount: amountText(e.gross, 18, 8) })
                  : t("Voucher from campaign {number} spent", { number: String(e.campaignId) });
              return (
                <li key={e.key} className={e.pass ? "" : "feed-paid"}>
                  <a href={e.pass ? mintLink(e.pass, hash) : txExplorerLink(hash)} target="_blank" rel="noreferrer">
                    {what}
                  </a>
                  <time dateTime={new Date(e.at * 1000).toISOString()}>{ago(e.at)}</time>
                </li>
              );
            })}
          </ol>
          <p>{t("Shows payments from the last five minutes, checked every 20 seconds.")}</p>
        </div>
      </div>
    </section>
  );
}
