import { useSyncExternalStore } from "react";
import { getLang, onLangChange } from "./i18n.js";

/** Re-renders the component when the language changes. Kept apart so scripts can use `t` without React. */
export const useLang = () => useSyncExternalStore(onLangChange, getLang, () => "en");
