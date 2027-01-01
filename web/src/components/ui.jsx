import React, { Component, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCircle2, Copy, Info, LoaderCircle, XCircle } from "lucide-react";
import { getLang, t } from "../lib/i18n.js";
import { explain } from "../lib/live.js";
import { sigilBands } from "../lib/sigil.js";
import { txExplorerLink } from "../lib/xlayer.js";

/** Lets React paint a busy state before synchronous signing work starts. */
export const nextPaint = () => new Promise((resolve) => setTimeout(resolve, 40));
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function friendlyError(error) {
  const err = explain(error);
  const text = err?.shortMessage || err?.message || t("Something went wrong. Try again.");
  if (/failed to fetch|networkerror|load failed/i.test(text)) {
    return t("Couldn't reach X Layer. Check your connection and try again.");
  }
  return text;
}

export const dateText = (unix) =>
  new Date(unix * 1000).toLocaleDateString(getLang() === "zh" ? "zh-CN" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

export function shortHash(value, head = 10, tail = 6) {
  if (!value || value.length <= head + tail + 1) return value || "";
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function Hash({ value, head, tail }) {
  return (
    <span className="hash" title={value}>
      {shortHash(value, head, tail)}
    </span>
  );
}

export function Sigil({ hash, size = 40, tone = "green", label }) {
  const fine = size >= 96;
  const bands = useMemo(() => (hash ? sigilBands(hash, fine) : null), [hash, fine]);
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };
  return (
    <svg className={`sigil sigil-${tone}`} viewBox="-1000 -1000 2000 2000" width={size} height={size} {...a11y}>
      {bands ? (
        bands.map(({ d, turns }, i) => (
          <g key={i} strokeWidth={fine ? 7 : 30}>
            {turns.map((turn) => (
              <path key={turn} d={d} transform={`rotate(${turn})`} />
            ))}
          </g>
        ))
      ) : (
        <circle className="sigil-empty" r="860" />
      )}
    </svg>
  );
}

export function Button({ busy, icon: Icon, children, variant = "", small, className = "", disabled, ...rest }) {
  return (
    <button
      type="button"
      className={`btn ${variant && `btn-${variant}`} ${small ? "btn-sm" : ""} ${className}`}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <LoaderCircle className="spin" size={small ? 15 : 17} /> : Icon && <Icon size={small ? 15 : 17} />}
      {children}
    </button>
  );
}

export function CopyButton({ text, label = t("Copy") }) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    } catch {
      toast(t("That didn't copy. Select the text and copy it yourself."), "bad");
    }
  }
  return (
    <Button small icon={done ? Check : Copy} onClick={copy}>
      {done ? t("Copied") : label}
    </Button>
  );
}

export function Field({ label, hint, error, children }) {
  return (
    <label className={`field ${error ? "field-bad" : ""}`}>
      <span className="field-label">{label}</span>
      {children}
      {(error || hint) && <span className="field-hint">{error || hint}</span>}
    </label>
  );
}

export function Segmented({ label, value, onChange, options }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tag({ tone = "plain", children }) {
  return <span className={`tag tag-${tone}`}>{children}</span>;
}

/** Link to a transaction on the block explorer. */
export function TxLink({ hash }) {
  return (
    <a href={txExplorerLink(hash)} target="_blank" rel="noreferrer">
      {t("View on OKLink")} <span className="hash">{shortHash(hash)}</span>
    </a>
  );
}

/**
 * How a transaction is going. `status` is null, or has any of: hash, error, done (a title).
 * The link appears as soon as there is a hash, before the transaction is in a block.
 */
export function TxNotice({ status, failTitle, children }) {
  if (!status) return null;
  const { hash, error, done } = status;
  if (!error && !done && !hash) return null;
  return (
    <Notice tone={error ? "bad" : done ? "good" : "info"} title={error ? failTitle : done || t("Sent. Waiting for X Layer")}>
      {error && <p>{error}</p>}
      {!error && done && children}
      {hash && <TxLink hash={hash} />}
    </Notice>
  );
}

const NOTICE_ICONS = { good: CheckCircle2, bad: XCircle, info: Info };

export function Notice({ tone = "info", title, children }) {
  const Icon = NOTICE_ICONS[tone] || Info;
  return (
    <div className={`notice notice-${tone}`} role={tone === "bad" ? "alert" : "status"}>
      <Icon size={18} />
      <div>
        {title && <strong>{title}</strong>}
        {children && <div className="notice-body">{children}</div>}
      </div>
    </div>
  );
}

export function PageHead({ title, children, action }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        <p>{children}</p>
      </div>
      {action && <div className="page-head-action">{action}</div>}
    </header>
  );
}

export function SectionHead({ title, children, action }) {
  return (
    <div className="section-head">
      <div>
        <h2>{title}</h2>
        {children && <p>{children}</p>}
      </div>
      {action}
    </div>
  );
}

export function Stamp({ tone = "green", children }) {
  return <span className={`stamp stamp-${tone}`}>{children}</span>;
}

/** The printed voucher used wherever the app shows value or authority. */
export function Voucher({ tone = "green", kind, serial, value, unit, rows, hash, sigilLabel, stamp, footer }) {
  return (
    <div className={`voucher-wrap voucher-${tone}`}>
      <article className="voucher">
        <div className="voucher-main">
          <div className="voucher-top">
            <span>{kind}</span>
            <span className="hash">{serial}</span>
          </div>
          <p className="voucher-value">
            {value}
            {unit && <small>{unit}</small>}
          </p>
          <dl>
            {rows.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="voucher-seal">
          <Sigil hash={hash} size={200} tone={tone} label={sigilLabel} />
          {stamp}
        </div>
        <div className="microprint" aria-hidden="true">
          {`${hash || ""} `.repeat(6)}
        </div>
      </article>
      {footer}
    </div>
  );
}

/** Keeps one broken screen from taking the whole app down with it. */
export class ErrorBoundary extends Component {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="page">
        <Notice tone="bad" title={t("This page stopped working")}>
          <p>{t("Your key and your vouchers aren't affected. Reload to carry on.")}</p>
          <div className="actions">
            <Button small onClick={() => window.location.reload()}>
              {t("Reload")}
            </Button>
          </div>
        </Notice>
      </div>
    );
  }
}

const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);
  const show = useCallback((message, tone = "good") => {
    clearTimeout(timer.current);
    setToast({ message, tone, key: Date.now() });
    timer.current = setTimeout(() => setToast(null), 5000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toast && (
          <div key={toast.key} className={`toast toast-${toast.tone}`}>
            {toast.tone === "bad" ? <XCircle size={18} /> : <CheckCircle2 size={18} />}
            {toast.message}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}
