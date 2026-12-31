import { Send } from "lucide-react";
import { t } from "../lib/i18n.js";
import { CopyButton } from "./ui.jsx";

/** Passes the public campaign on, once someone has claimed from it. */
export default function ShareDrop({ campaign }) {
  if (campaign.vouchersLeft < 1) return null;
  const link = `${window.location.origin}/?tab=claim`;
  const text = t("I claimed a quantum-proof voucher on X Layer with SigilPay. No wallet, no gas. {count} left:", {
    count: campaign.vouchersLeft,
  });
  return (
    <div className="share-drop">
      <p>{t("Know someone who'd want one? {count} left.", { count: campaign.vouchersLeft })}</p>
      <div className="actions">
        <a
          className="btn btn-sm"
          href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`${text} ${link}`)}`}
          target="_blank"
          rel="noreferrer"
        >
          {t("Post on X")}
        </a>
        <a
          className="btn btn-sm"
          href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noreferrer"
        >
          <Send size={16} aria-hidden="true" /> Telegram
        </a>
        <CopyButton text={link} label={t("Copy link")} />
      </div>
    </div>
  );
}
