import { useSyncExternalStore } from "react";
import zh from "./zh.js";

const STORAGE_KEY = "sigilpay.lang";
const listeners = new Set();

function firstLanguage() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "zh") return saved;
    return navigator.language?.toLowerCase().startsWith("zh") ? "zh" : "en";
  } catch {
    return "en";
  }
}

let lang = firstLanguage();

export function getLang() {
  return lang;
}

export function setLang(next) {
  lang = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Private windows can refuse storage. The choice still holds until reload.
  }
  applyLang();
  listeners.forEach((notify) => notify());
}

export function applyLang() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
}

/**
 * Translates an English string. English is the key, so a missing entry shows English rather
 * than a code, and tests/i18n.test.mjs fails if any string has no Chinese version.
 */
export function t(text, values) {
  const template = lang === "zh" ? (zh[text] ?? text) : text;
  return values ? template.replace(/\{(\w+)\}/g, (all, name) => (name in values ? String(values[name]) : all)) : template;
}

/** Marks a string in a constant for translation, so the tests can find it. `t` does the work later. */
export const k = (text) => text;

/** Re-renders the component when the language changes. */
export function useLang() {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    getLang,
    () => "en"
  );
}
