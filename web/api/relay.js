import { formatEther, isAddress, isHexString, parseEther, parseUnits } from "ethers";
import { createChain } from "../server/chain.js";
import { createLimiter, memoryStore, redisStore } from "../server/limiter.js";
import { ALLOWED_CALLS, RelayError, relay } from "../server/relay-core.js";

let cached;

/** A limit from the environment. A typo falls back to the default, because NaN would mean no limit. */
export function limitFrom(value, fallback) {
  const text = String(value ?? "").trim();
  return /^\d{1,9}$/.test(text) ? Number(text) : fallback;
}

function setup() {
  if (cached) return cached;
  const env = process.env;
  const vaultAddress = env.VITE_SIGIL_VAULT_ADDRESS || "";
  const sbtAddress = env.VITE_SIGIL_SBT_ADDRESS || "";
  const key = (env.RELAYER_PRIVATE_KEY || "").trim();
  const privateKey = key && !key.startsWith("0x") ? `0x${key}` : key;
  if (!isAddress(vaultAddress) || !isAddress(sbtAddress) || !isHexString(privateKey, 32)) return null;

  const config = {
    vaultAddress,
    sbtAddress,
    limits: {
      perIp: { max: limitFrom(env.RELAY_PER_IP_HOUR, 12), seconds: 3600 },
      perKey: { max: limitFrom(env.RELAY_PER_KEY_HOUR, 8), seconds: 3600 },
      global: { max: limitFrom(env.RELAY_PER_DAY, 400), seconds: 86400 },
      maxGas: BigInt(limitFrom(env.RELAY_MAX_GAS, 4_000_000)),
      maxGasPrice: parseUnits(env.RELAY_MAX_GAS_PRICE_GWEI || "5", "gwei"),
      minBalance: parseEther(env.RELAY_MIN_BALANCE_OKB || "0.001"),
    },
  };
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  const shared = Boolean(url && token);
  cached = {
    config,
    shared,
    limiter: createLimiter(shared ? redisStore(url, token) : memoryStore()),
    chain: createChain({
      rpcUrl: env.XLAYER_RPC_URL || env.VITE_XLAYER_RPC_URL || "https://rpc.xlayer.tech",
      chainId: 196,
      privateKey,
      vaultAddress,
      sbtAddress,
    }),
  };
  return cached;
}

async function health(ready) {
  if (!ready) return { ok: true, enabled: false, reason: "The relayer isn't configured yet." };
  const status = {
    ok: true,
    enabled: true,
    chainId: 196,
    relayer: ready.chain.address,
    vault: ready.config.vaultAddress,
    sbt: ready.config.sbtAddress,
    calls: ALLOWED_CALLS,
    sharedLimits: ready.shared,
  };
  try {
    const { balance } = await ready.chain.funds();
    status.balance = `${formatEther(balance)} OKB`;
    status.enabled = balance > ready.config.limits.minBalance;
  } catch {
    status.balance = "unknown";
  }
  return status;
}

export default async function handler(req, res) {
  res.setHeader("cache-control", "no-store");
  try {
    const ready = setup();
    if (req.method === "GET" || req.method === "HEAD") return res.status(200).json(await health(ready));
    if (req.method !== "POST") {
      res.setHeader("allow", "GET, POST");
      return res.status(405).json({ code: "METHOD", error: "Use GET or POST." });
    }
    if (!ready) throw new RelayError(503, "DISABLED", "The relayer isn't configured yet.");
    if (!String(req.headers["content-type"]).startsWith("application/json")) {
      throw new RelayError(415, "BAD_REQUEST", "Send JSON.");
    }
    // Vercel sets x-real-ip itself, so a caller can't fake it.
    const ip = req.headers["x-real-ip"] || req.socket?.remoteAddress || "unknown";
    let body;
    try {
      body = req.body; // Vercel parses this on first read, and throws if it isn't JSON.
    } catch {
      throw new RelayError(400, "BAD_REQUEST", "That isn't valid JSON.");
    }
    return res.status(200).json(await relay({ body, ip }, ready));
  } catch (err) {
    if (err instanceof RelayError) {
      if (err.retryAfter) res.setHeader("retry-after", String(err.retryAfter));
      return res.status(err.status).json({ code: err.code, error: err.message });
    }
    // RPC errors can include the request, so only a short code goes to the log or the caller.
    console.error("relay failed:", err?.code || err?.name || "unknown");
    return res.status(502).json({ code: "UPSTREAM", error: "X Layer didn't answer. Nothing was lost. Try again." });
  }
}
