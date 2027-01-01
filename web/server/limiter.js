import { RelayError } from "./relay-core.js";

/**
 * Fixed-window rate limiter.
 *
 * Vercel runs several copies of a function, and each has its own memory. With only the memory
 * store, limits apply per copy. Set KV_REST_API_URL and KV_REST_API_TOKEN (Vercel KV or
 * Upstash Redis) to share one count between them all.
 */
export function createLimiter(store, now = Date.now) {
  return {
    async check(name, { max, seconds }) {
      const window = Math.floor(now() / 1000 / seconds);
      const count = await store.increment(`relay:${name}:${window}`, seconds);
      if (!(count <= max)) {
        const wait = seconds - (Math.floor(now() / 1000) % seconds);
        const error = new RelayError(429, "RATE_LIMITED", "Too many requests. Wait a while and try again.");
        error.retryAfter = wait;
        throw error;
      }
    },
    recall: (id) => store.get(`relay:sent:${id}`),
    remember: (id, hash) => store.set(`relay:sent:${id}`, hash, 600),
  };
}

export function memoryStore(now = Date.now) {
  const entries = new Map();
  const live = (key) => {
    const entry = entries.get(key);
    return entry && entry.until > now() ? entry : null;
  };
  const sweep = () => {
    if (entries.size > 5000) for (const [key, entry] of entries) if (entry.until <= now()) entries.delete(key);
  };
  return {
    async increment(key, seconds) {
      sweep();
      const entry = live(key) ?? { value: 0, until: now() + seconds * 1000 };
      entry.value += 1;
      entries.set(key, entry);
      return entry.value;
    },
    async get(key) {
      return live(key)?.value ?? null;
    },
    async set(key, value, seconds) {
      entries.set(key, { value, until: now() + seconds * 1000 });
    },
  };
}

export function redisStore(url, token) {
  async function run(...commands) {
    const res = await fetch(`${url.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`Rate limit store answered ${res.status}`);
    const answers = await res.json();
    // A command can fail inside a 200 answer. Without a count there's no limit, so stop here.
    if (!Array.isArray(answers) || answers.some((r) => r.error)) throw new Error("Rate limit store refused a command");
    return answers.map((r) => r.result);
  }
  return {
    increment: async (key, seconds) => (await run(["INCR", key], ["EXPIRE", key, seconds]))[0],
    get: async (key) => (await run(["GET", key]))[0],
    set: (key, value, seconds) => run(["SET", key, value, "EX", seconds]),
  };
}
