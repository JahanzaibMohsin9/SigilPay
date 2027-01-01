import { getAddress, concat } from "ethers";
import { t } from "./i18n.js";

export const XLAYER_MAINNET = {
  chainId: 196,
  chainIdHex: "0xc4",
  name: "X Layer Mainnet",
  rpcUrl: import.meta.env?.VITE_XLAYER_RPC_URL || "https://rpc.xlayer.tech",
  explorerUrl: "https://www.oklink.com/x-layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
};

export const PRECOMPILES = {
  ML_DSA_65: "0x786C617965720000000000000000000000000100",
  SLH_DSA_128S: "0x786C617965720000000000000000000000000101",
};

/** Stablecoins on X Layer. Both have 6 decimals. */
export const TOKENS = {
  USDT: "0x1E4a5963aBFD975d8c9021ce480b42188849D41d",
  USDG: "0x4ae46a509F6b1D9056937BA4500cb143933D2dc8",
};

export const DEPLOYED = {
  vaultAddress: import.meta.env?.VITE_SIGIL_VAULT_ADDRESS || "",
  sbtAddress: import.meta.env?.VITE_SIGIL_SBT_ADDRESS || "",
  demoCampaignId: Number(import.meta.env?.VITE_DEMO_CAMPAIGN_ID || "1"),
  /** Takes the one-click payments on the claim page. The campaign's guardians approved it. */
  demoShop: "0x86D9F5293ac9B024C9b127D7d622CB44A2cf62BC",
};

/**
 * Converts a standard 0x EVM address to X Layer's canonical XKO-prefixed format
 * (matching okx/xlayer-sdk address conversion).
 */
export function toXkoAddress(evmAddress) {
  if (!evmAddress) return "";
  const normalized = getAddress(evmAddress);
  return `XKO${normalized.slice(2)}`;
}

/**
 * Converts an XKO... or 0x... address to an EIP-55 checksummed 0x address.
 */
export function toEvmAddress(input) {
  if (!input) return "";
  const trimmed = input.trim();
  if (/^xko[0-9a-fA-F]{40}$/i.test(trimmed)) {
    return getAddress(`0x${trimmed.slice(3)}`);
  }
  return getAddress(trimmed);
}

export function shortAddr(addr) {
  if (!addr || addr.length < 12) return addr || "";
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function txExplorerLink(txHash) {
  return `${XLAYER_MAINNET.explorerUrl}/tx/${txHash}`;
}

export function addressExplorerLink(address) {
  return `${XLAYER_MAINNET.explorerUrl}/address/${address}`;
}

export async function rpcCall(method, params = [], rpcUrl = XLAYER_MAINNET.rpcUrl) {
  let json;
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(15_000),
    });
    // A busy node may answer with a web page instead of JSON.
    json = await res.json();
  } catch {
    throw new Error(t("Couldn't reach X Layer. Check your connection and try again."));
  }
  if (json.error) {
    throw new Error(json.error.message || `RPC error on ${method}`);
  }
  return json.result;
}

export async function fetchNetworkStatus(rpcUrl = XLAYER_MAINNET.rpcUrl) {
  const started = performance.now();
  const [chainHex, blockHex, gasHex] = await Promise.all([
    rpcCall("eth_chainId", [], rpcUrl),
    rpcCall("eth_blockNumber", [], rpcUrl),
    rpcCall("eth_gasPrice", [], rpcUrl),
  ]);
  return {
    chainId: parseInt(chainHex, 16),
    blockNumber: parseInt(blockHex, 16),
    gasPriceWei: BigInt(gasHex),
    latencyMs: Math.round(performance.now() - started),
  };
}

/**
 * Live read-only eth_call against X Layer Mainnet ML-DSA-65 precompile (...0100).
 * Byte order: pk(1952) || sig(3309) || msg(32) = 5,293 bytes.
 */
export async function verifyMLDSA65OnChain(publicKey, signature, digestBytes, rpcUrl = XLAYER_MAINNET.rpcUrl) {
  const payload = concat([publicKey, signature, digestBytes]);
  const started = performance.now();
  const resultHex = await rpcCall(
    "eth_call",
    [{ to: PRECOMPILES.ML_DSA_65, data: payload }, "latest"],
    rpcUrl
  );
  const latencyMs = Math.round(performance.now() - started);
  const valid = resultHex && resultHex !== "0x" && BigInt(resultHex) === 1n;
  return { valid, raw: resultHex, latencyMs, payloadBytes: (payload.length - 2) / 2 };
}

/**
 * Live read-only eth_call against X Layer Mainnet SLH-DSA-SHA2-128s precompile (...0101).
 * Byte order: pk(32) || msg(32) || sig(7856) = 7,920 bytes.
 */
export async function verifySLHDSAOnChain(publicKey, digestBytes, signature, rpcUrl = XLAYER_MAINNET.rpcUrl) {
  const payload = concat([publicKey, digestBytes, signature]);
  const started = performance.now();
  const resultHex = await rpcCall(
    "eth_call",
    [{ to: PRECOMPILES.SLH_DSA_128S, data: payload }, "latest"],
    rpcUrl
  );
  const latencyMs = Math.round(performance.now() - started);
  const valid = resultHex && resultHex !== "0x" && BigInt(resultHex) === 1n;
  return { valid, raw: resultHex, latencyMs, payloadBytes: (payload.length - 2) / 2 };
}

/** Reads a pasted 0x or XKO address, or returns "" if it isn't one. */
export function readAddress(input) {
  try {
    return toEvmAddress(input);
  } catch {
    return "";
  }
}

const isPhone = () => /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);

/** OKX's link for opening a site in its app, or its download page if the app isn't installed. */
export const okxAppLink = (url) =>
  `https://web3.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${encodeURIComponent(url)}`)}`;

const onXLayer = (chainId) => Number(chainId) === XLAYER_MAINNET.chainId;

/**
 * Whether a wallet event means the connection no longer holds. Wallets also send these events
 * right after connecting or switching to X Layer, when nothing has really changed.
 */
export const accountsMoved = (accounts, address) => accounts?.[0]?.toLowerCase() !== address.toLowerCase();
export const chainMoved = (chainId) => !onXLayer(chainId);

/**
 * Connects OKX Wallet (prioritized) or standard EIP-1193 wallet and switches to X Layer Mainnet (196).
 */
export async function connectWallet() {
  const provider =
    typeof window !== "undefined" ? window.okxwallet || window.ethereum : null;
  if (!provider && isPhone()) {
    window.location.href = okxAppLink(window.location.href);
    throw new Error(t("Opening OKX Wallet. SigilPay makes a separate key there."));
  }
  if (!provider) {
    throw new Error(t("No wallet found. Install OKX Wallet, or keep using the key in your browser."));
  }
  const walletName = window.okxwallet ? "OKX Wallet" : "Browser Wallet";
  const accounts = await provider.request({ method: "eth_requestAccounts" });
  if (!accounts || accounts.length === 0) {
    throw new Error(t("You turned down the connection in your wallet."));
  }

  const isReady = async () => onXLayer(await provider.request({ method: "eth_chainId" }));
  if (!(await isReady())) {
    try {
      await provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: XLAYER_MAINNET.chainIdHex }],
      });
    } catch (switchErr) {
      // 4001 means the person said no. Anything else usually means the wallet doesn't know X Layer
      // yet, and wallets disagree about which code to use for that.
      if (switchErr?.code !== 4001) {
        await provider.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: XLAYER_MAINNET.chainIdHex,
              chainName: XLAYER_MAINNET.name,
              rpcUrls: [XLAYER_MAINNET.rpcUrl],
              nativeCurrency: XLAYER_MAINNET.nativeCurrency,
              blockExplorerUrls: [XLAYER_MAINNET.explorerUrl],
            },
          ],
        });
      } else {
        throw switchErr;
      }
    }
    if (!(await isReady())) throw new Error(t("Switch your wallet to X Layer Mainnet, then connect again."));
  }

  const evmAddress = getAddress(accounts[0]);
  return {
    provider,
    walletName,
    address: evmAddress,
    xkoAddress: toXkoAddress(evmAddress),
  };
}
