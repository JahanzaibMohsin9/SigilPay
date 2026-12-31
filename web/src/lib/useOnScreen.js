import { useEffect, useRef, useState } from "react";

const GIVE_UP_MS = 12_000;
const RETRY_MS = 5_000;

const timeout = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));

/**
 * Loads something again and again while its element is on screen, and rests otherwise. The last
 * answer stays when a later one fails, with `failed` set so the page can say so.
 */
export function useOnScreen(load, everyMs, { on = true, margin = "300px" } = {}) {
  const ref = useRef(null);
  const loader = useRef(load);
  loader.current = load;
  const [state, setState] = useState({ data: null, failed: false });

  useEffect(() => {
    if (!on || !ref.current) return undefined;
    let stopped = false;
    let busy = false;
    let visible = false;
    let timer;
    async function refresh() {
      clearTimeout(timer);
      if (busy || !visible || document.hidden) return;
      busy = true;
      let wait = everyMs;
      try {
        const data = await Promise.race([loader.current(), timeout(GIVE_UP_MS)]);
        if (!stopped) setState({ data, failed: false });
      } catch {
        if (!stopped) setState((prev) => ({ ...prev, failed: true }));
        wait = RETRY_MS;
      } finally {
        busy = false;
        if (!stopped) timer = setTimeout(refresh, wait);
      }
    }
    // An element in a hidden tab of the app counts as off screen too.
    const watcher = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting;
        refresh();
      },
      { rootMargin: margin }
    );
    watcher.observe(ref.current);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearTimeout(timer);
      watcher.disconnect();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [on, everyMs, margin]);

  return { ref, ...state };
}
