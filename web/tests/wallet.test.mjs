import test from "node:test";
import assert from "node:assert/strict";
import { accountsMoved, chainMoved, connectWallet, okxAppLink, readAddress } from "../src/lib/xlayer.js";

const ADDRESS = "0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625";

/** A wallet that starts on another chain and answers the way OKX Wallet or MetaMask might. */
function fakeWallet({ chain = "0x1", knows = true, switchError = { code: 4902 } } = {}) {
  const calls = [];
  return {
    calls,
    async request({ method }) {
      calls.push(method);
      if (method === "eth_requestAccounts") return [ADDRESS.toLowerCase()];
      if (method === "eth_chainId") return chain;
      if (method === "wallet_switchEthereumChain" && !knows) throw switchError;
      if (method === "wallet_addEthereumChain") knows = true;
      chain = "0xc4";
      return null;
    },
  };
}

async function connectWith(provider) {
  globalThis.window = { okxwallet: provider };
  try {
    return await connectWallet();
  } finally {
    delete globalThis.window;
  }
}

test("Events a wallet sends after connecting don't drop the connection", () => {
  assert.equal(accountsMoved([ADDRESS.toLowerCase()], ADDRESS), false);
  assert.equal(chainMoved("0xc4"), false);
  assert.equal(chainMoved("0xC4"), false);
  assert.equal(chainMoved(196), false);
});

test("A real change of account or chain does drop it", () => {
  assert.equal(accountsMoved([], ADDRESS), true);
  assert.equal(accountsMoved(["0x0000000000000000000000000000000000000001"], ADDRESS), true);
  assert.equal(chainMoved("0x1"), true);
});

test("Connecting switches to X Layer, adding it when the wallet doesn't know it", async () => {
  const known = fakeWallet();
  assert.equal((await connectWith(known)).address, ADDRESS);
  assert.ok(!known.calls.includes("wallet_addEthereumChain"));
  for (const code of [4902, -32603]) {
    const unknown = fakeWallet({ knows: false, switchError: { code } });
    assert.equal((await connectWith(unknown)).walletName, "OKX Wallet");
    assert.ok(unknown.calls.includes("wallet_addEthereumChain"));
  }
});

test("Turning down the switch isn't followed by another request", async () => {
  const wallet = fakeWallet({ knows: false, switchError: { code: 4001 } });
  await assert.rejects(connectWith(wallet));
  assert.ok(!wallet.calls.includes("wallet_addEthereumChain"));
});

test("Pasted addresses work in 0x and XKO form, and bad ones are refused", () => {
  assert.equal(readAddress(` ${ADDRESS} `), ADDRESS);
  assert.equal(readAddress(`XKO${ADDRESS.slice(2)}`), ADDRESS);
  assert.equal(readAddress(ADDRESS.replace("B", "b")), "", "a mistyped checksum is caught");
  for (const bad of ["", "0x123", "hello"]) assert.equal(readAddress(bad), "");
});

test("The OKX app link carries the page address", () => {
  const link = new URL(okxAppLink("https://example.test/?tab=claim#campaign=1&code=A"));
  const inner = link.searchParams.get("deeplink");
  assert.equal(new URL(inner).searchParams.get("dappUrl"), "https://example.test/?tab=claim#campaign=1&code=A");
});
