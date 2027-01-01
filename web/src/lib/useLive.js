import { useCallback, useEffect, useRef, useState } from "react";
import { LIVE, explain } from "./live.js";

/**
 * Loads something from the contracts and loads it again when `deps` change. Does nothing until
 * the contracts are deployed. A slow answer to an old question never replaces a newer one, and an
 * answer never outlives its question: changing `deps` clears it. If only a reload fails, the last
 * answer stays and `error` is set beside it.
 */
export function useLive(load, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: LIVE });
  const latest = useRef(0);
  const loader = useRef(load);
  loader.current = load;

  const reload = useCallback(async () => {
    if (!LIVE) return null;
    const run = ++latest.current;
    try {
      const data = await loader.current();
      if (run === latest.current) setState({ data, error: null, loading: false });
      return data;
    } catch (err) {
      if (run === latest.current) setState((prev) => ({ ...prev, error: explain(err), loading: false }));
      return null;
    }
  }, []);

  useEffect(() => {
    if (!LIVE) return undefined;
    setState({ data: null, error: null, loading: true });
    const timer = setTimeout(reload, 200);
    return () => {
      clearTimeout(timer);
      latest.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { ...state, reload };
}
