import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCircle2, Copy, Info, LoaderCircle, XCircle } from "lucide-react";
import { sigilBands } from "../lib/sigil.js";

/** Lets React paint a busy state before synchronous signing work starts. */
export const nextPaint = () => new Promise((resolve) => setTimeout(resolve, 40));
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function friendlyError(err, fallback = "Something went wrong. Try again.") {
  const text = err?.shortMessage || err?.message || fallback;
  if (/failed to fetch|networkerror|load failed/i.test(text)) {
    return "Couldn't reach X Layer. Check your connection and try again.";
  }
  return text;
}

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

export function CopyButton({ text, label = "Copy", what = "Copied" }) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    } catch {
      toast(`${what} failed. Select the text and copy it yourself.`, "bad");
    }
  }
  return (
    <Button small icon={done ? Check : Copy} onClick={copy}>
      {done ? "Copied" : label}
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
