/**
 * localStorage that never throws. Browsers refuse it when cookies are blocked, in some private
 * windows, and when it's full. `set` says whether the value was kept.
 */
export const storage = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Nothing was kept, so there's nothing to remove.
    }
  },
};

/** Like JSON.stringify, but large whole numbers survive: 5n is stored as "5n". */
export const pack = (value) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? `${v}n` : v));

/** Reads back what `pack` wrote, or returns `fallback` if there's nothing usable. */
export function unpack(text, fallback = null) {
  try {
    return JSON.parse(text, (_, v) => (typeof v === "string" && /^-?\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v)) ?? fallback;
  } catch {
    return fallback;
  }
}

/** A saved list, or an empty one if nothing usable is there. */
export function savedList(key) {
  try {
    const list = JSON.parse(storage.get(key) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
