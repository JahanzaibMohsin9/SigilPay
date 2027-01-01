import test from "node:test";
import assert from "node:assert/strict";
import { Interface, ZeroHash, keccak256, toUtf8Bytes } from "ethers";
import { generateMLDSA65, generateSLHDSA128s, signMLDSA65, signSLHDSA128s } from "../src/lib/pq.js";
import {
  SIGIL_SBT_ABI,
  SIGIL_VAULT_ABI,
  computeClaimDigest,
  computeLinkWalletDigest,
  computeOpenDropNullifier,
  computeRedeemDigest,
  computeRotateKeyDigest,
  computeSbtMintDigest,
  computeVoucherId,
} from "../src/lib/contracts.js";
import { ALLOWED_CALLS, MAX_BATCH, network, relay } from "../server/relay-core.js";
import { createLimiter, memoryStore, redisStore } from "../server/limiter.js";
import handler, { limitFrom } from "../api/relay.js";

const vaultAddress = "0x00000000000000000000000000000000000051A1";
const sbtAddress = "0x0000000000000000000000000000000000005B71";
const owner = "0x70586BeEB7b7Aa2e7966DF9c8493C6CbFd75C625";
const vault = new Interface(SIGIL_VAULT_ABI);
const sbt = new Interface(SIGIL_SBT_ABI);
const user = generateMLDSA65();
const other = generateMLDSA65();
const paper = generateSLHDSA128s();

function setup(overrides = {}) {
  const sent = [];
  const clock = { now: 1_800_000_000_000 };
  const chain = {
    campaignRound: async () => 3n,
    passOfKey: async () => ({ tokenId: 7n, nonce: 2n }),
    passById: async () => ({ mlDsaKeyHash: other.fingerprint, nonce: 4n }),
    estimateGas: async () => 400_000n,
    funds: async () => ({ gasPrice: 20_000_000n, balance: 10n ** 18n }),
    send: async (to, data) => {
      sent.push({ to, data });
      return keccak256(toUtf8Bytes(`tx${sent.length}`));
    },
    ...overrides.chain,
  };
  const config = {
    vaultAddress,
    sbtAddress,
    limits: {
      perIp: { max: 100, seconds: 3600 },
      perKey: { max: 100, seconds: 3600 },
      global: { max: 100, seconds: 86400 },
      maxGas: 4_000_000n,
      maxGasPrice: 5_000_000_000n,
      minBalance: 10n ** 15n,
      ...overrides.limits,
    },
  };
  const now = () => clock.now;
  const deps = { config, chain, limiter: createLimiter({ ...memoryStore(now), ...overrides.store }, now) };
  return { sent, clock, go: (to, data, ip = "1.1.1.1") => relay({ body: { to, data }, ip }, deps) };
}

const code = (expected) => (err) => {
  assert.equal(err.code, expected);
  return true;
};

function claim({ key = user, signer = key, round = 3 } = {}) {
  const nullifier = computeOpenDropNullifier(1, round, key.fingerprint);
  const digest = computeClaimDigest({ vaultAddress, campaignId: 1, round, nullifier, mlDsaKeyHash: key.fingerprint, owner });
  const { signatureHex } = signMLDSA65(digest, signer.secretKey);
  return vault.encodeFunctionData("claimVoucher", [1, nullifier, [], "XLAYERPQ", owner, key.publicKeyHex, signatureHex]);
}

function bill(nonce, amount = 5n, signedAmount = amount) {
  const req = {
    voucherId: computeVoucherId(1, user.fingerprint),
    merchant: owner,
    amount,
    billId: keccak256(toUtf8Bytes(`bill${nonce}`)),
    nonce,
    deadline: 2_000_000_000,
  };
  const digest = computeRedeemDigest({ vaultAddress, ...req, amount: signedAmount });
  return { ...req, mlDsaPubKey: user.publicKeyHex, mlDsaSig: signMLDSA65(digest, user.secretKey).signatureHex };
}

test("Relayer pays for exactly the six agreed calls", () => {
  assert.deepEqual(ALLOWED_CALLS.sort(), [
    "sbt.linkWallet",
    "sbt.mintWithProof",
    "sbt.rotateKeyWithSLHDSA",
    "vault.batchRedeemVouchers",
    "vault.claimVoucher",
    "vault.redeemVoucher",
  ]);
});

test("Relayer sends a properly signed call of every allowed kind", async () => {
  const { go, sent } = setup();
  await go(vaultAddress, claim());
  await go(vaultAddress, vault.encodeFunctionData("redeemVoucher", [bill(0)]));
  await go(vaultAddress, vault.encodeFunctionData("batchRedeemVouchers", [[bill(1), bill(2)]]));

  const mint = computeSbtMintDigest({ sbtAddress, recipient: owner, mlDsaKeyHash: user.fingerprint });
  await go(
    sbtAddress,
    sbt.encodeFunctionData("mintWithProof", [owner, user.publicKeyHex, signMLDSA65(mint, user.secretKey).signatureHex])
  );

  const link = computeLinkWalletDigest({ sbtAddress, tokenId: 7, mlDsaKeyHash: user.fingerprint, newOwner: owner, nonce: 2 });
  await go(
    sbtAddress,
    sbt.encodeFunctionData("linkWallet", [owner, user.publicKeyHex, signMLDSA65(link, user.secretKey).signatureHex])
  );

  const rotate = computeRotateKeyDigest({
    sbtAddress,
    tokenId: 9,
    mlDsaKeyHash: other.fingerprint,
    newKeyHash: user.fingerprint,
    nextRecoveryHash: ZeroHash,
    nonce: 4,
  });
  await go(
    sbtAddress,
    sbt.encodeFunctionData("rotateKeyWithSLHDSA", [
      9,
      ZeroHash,
      user.publicKeyHex,
      signMLDSA65(rotate, user.secretKey).signatureHex,
      paper.publicKeyHex,
      signSLHDSA128s(rotate, paper.secretKey).signatureHex,
    ])
  );
  assert.equal(sent.length, 6);
});

test("Relayer refuses other contracts, other calls and padded calldata", async () => {
  const { go, sent } = setup();
  await assert.rejects(go(owner, claim()), code("NOT_ALLOWED"));
  await assert.rejects(go(sbtAddress, claim()), code("NOT_ALLOWED"));
  await assert.rejects(go(vaultAddress, vault.encodeFunctionData("refundExpired", [1])), code("NOT_ALLOWED"));
  await assert.rejects(go(vaultAddress, vault.encodeFunctionData("fundCampaign", [1, 1])), code("NOT_ALLOWED"));
  await assert.rejects(go(vaultAddress, "0xdeadbeef"), code("NOT_ALLOWED"));
  await assert.rejects(go(vaultAddress, `${claim()}${"00".repeat(5000)}`), code("BAD_REQUEST"));
  await assert.rejects(go(vaultAddress, claim().slice(0, 200)), code("BAD_REQUEST"));
  await assert.rejects(go(vaultAddress, `0x${"ff".repeat(150_000)}`), code("TOO_LARGE"));
  await assert.rejects(go("nonsense", claim()), code("BAD_REQUEST"));
  await assert.rejects(go(undefined, undefined), code("BAD_REQUEST"));
  assert.equal(sent.length, 0);
});

test("Relayer refuses forged, altered and stale signatures without sending", async () => {
  const { go, sent } = setup({ chain: { estimateGas: () => assert.fail("reached the chain") } });
  await assert.rejects(go(vaultAddress, claim({ signer: other })), code("BAD_SIGNATURE"));
  await assert.rejects(go(vaultAddress, claim({ round: 2 })), code("BAD_SIGNATURE"));
  await assert.rejects(go(vaultAddress, vault.encodeFunctionData("redeemVoucher", [bill(0, 9n, 5n)])), code("BAD_SIGNATURE"));
  await assert.rejects(
    go(vaultAddress, vault.encodeFunctionData("batchRedeemVouchers", [[bill(0), bill(1, 9n, 5n)]])),
    code("BAD_SIGNATURE")
  );
  await assert.rejects(go(vaultAddress, vault.encodeFunctionData("batchRedeemVouchers", [[]])), code("BAD_BATCH"));
  const tooMany = Array(MAX_BATCH + 1).fill(bill(0));
  await assert.rejects(go(vaultAddress, vault.encodeFunctionData("batchRedeemVouchers", [tooMany])), (err) =>
    ["BAD_BATCH", "TOO_LARGE"].includes(err.code)
  );

  const digest = computeRotateKeyDigest({
    sbtAddress,
    tokenId: 9,
    mlDsaKeyHash: other.fingerprint,
    newKeyHash: user.fingerprint,
    nextRecoveryHash: ZeroHash,
    nonce: 4,
  });
  const forged = signSLHDSA128s(digest, paper.secretKey).signature;
  forged[0] ^= 1;
  const data = sbt.encodeFunctionData("rotateKeyWithSLHDSA", [
    9,
    ZeroHash,
    user.publicKeyHex,
    signMLDSA65(digest, user.secretKey).signatureHex,
    paper.publicKeyHex,
    forged,
  ]);
  await assert.rejects(go(sbtAddress, data), code("BAD_SIGNATURE"));
  assert.equal(sent.length, 0);
});

test("Relayer limits each address, each key and the day as a whole", async () => {
  const perIp = setup({ limits: { perIp: { max: 2, seconds: 3600 } } });
  await assert.rejects(perIp.go(vaultAddress, claim({ signer: other })), code("BAD_SIGNATURE"));
  await perIp.go(vaultAddress, claim());
  await assert.rejects(perIp.go(vaultAddress, claim({ key: other })), code("RATE_LIMITED"));
  await perIp.go(vaultAddress, claim({ key: other }), "2.2.2.2");
  perIp.clock.now += 3_600_000;
  await perIp.go(vaultAddress, vault.encodeFunctionData("redeemVoucher", [bill(0)]));

  const perKey = setup({ limits: { perKey: { max: 1, seconds: 3600 } } });
  await perKey.go(vaultAddress, vault.encodeFunctionData("redeemVoucher", [bill(0)]), "1.1.1.1");
  await assert.rejects(
    perKey.go(vaultAddress, vault.encodeFunctionData("redeemVoucher", [bill(1)]), "2.2.2.2"),
    code("RATE_LIMITED")
  );

  const daily = setup({ limits: { global: { max: 1, seconds: 86400 } } });
  await daily.go(vaultAddress, claim(), "1.1.1.1");
  await assert.rejects(daily.go(vaultAddress, claim({ key: other }), "2.2.2.2"), code("RATE_LIMITED"));
});

test("Relayer never pays for a call that would fail, costs too much or empties it", async () => {
  const revert = Object.assign(new Error("reverted"), { data: vault.encodeErrorResult("NullifierAlreadyUsed", []) });
  const failing = setup({ chain: { estimateGas: () => Promise.reject(revert) } });
  await assert.rejects(failing.go(vaultAddress, claim()), code("NullifierAlreadyUsed"));

  const heavy = setup({ chain: { estimateGas: async () => 9_000_000n } });
  await assert.rejects(heavy.go(vaultAddress, claim()), code("TOO_EXPENSIVE"));

  const pricey = setup({ chain: { funds: async () => ({ gasPrice: 10n ** 12n, balance: 10n ** 18n }) } });
  await assert.rejects(pricey.go(vaultAddress, claim()), code("GAS_PRICE_HIGH"));

  const broke = setup({ chain: { funds: async () => ({ gasPrice: 20_000_000n, balance: 10n ** 15n }) } });
  await assert.rejects(broke.go(vaultAddress, claim()), code("OUT_OF_FUNDS"));
  for (const s of [failing, heavy, pricey, broke]) assert.equal(s.sent.length, 0);
});

test("Relayer answers a repeated request with the first transaction", async () => {
  const { go, sent } = setup();
  const data = claim();
  const first = await go(vaultAddress, data);
  const second = await go(vaultAddress, data);
  assert.equal(second.hash, first.hash);
  assert.equal(second.repeated, true);
  assert.equal(sent.length, 1);
});

test("/api/relay answers 200 to a health check before it is configured", async () => {
  const call = async (req) => {
    const out = { headers: {} };
    const res = {
      setHeader: (k, v) => (out.headers[k] = v),
      status: (s) => ((out.status = s), res),
      json: (b) => ((out.body = b), res),
    };
    await handler({ headers: {}, ...req }, res);
    return out;
  };
  const health = await call({ method: "GET" });
  assert.equal(health.status, 200);
  assert.equal(health.body.enabled, false);
  assert.equal((await call({ method: "POST", headers: { "content-type": "application/json" }, body: {} })).status, 503);
  assert.equal((await call({ method: "DELETE" })).status, 405);
});

test("Relayer still reports a sent transaction when it can't be remembered", async () => {
  const { go, sent } = setup({ store: { set: async () => Promise.reject(new Error("store is down")) } });
  assert.match((await go(vaultAddress, claim())).hash, /^0x/);
  assert.equal(sent.length, 1);
});

test("Relayer refuses everything when the shared counter is broken", async () => {
  const realFetch = globalThis.fetch;
  try {
    for (const answer of [[{ error: "READONLY" }, { error: "READONLY" }], { error: "nope" }]) {
      globalThis.fetch = async () => new Response(JSON.stringify(answer));
      await assert.rejects(redisStore("https://kv.example.test", "token").increment("x", 60), /refused/);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  const { go, sent } = setup({ store: { increment: async () => undefined } });
  await assert.rejects(go(vaultAddress, claim()), code("RATE_LIMITED"));
  assert.equal(sent.length, 0);
});

test("A mistyped limit falls back to the default instead of switching it off", () => {
  for (const bad of [undefined, "", "lots", "-1", "1e9", "NaN"]) assert.equal(limitFrom(bad, 12), 12);
  assert.equal(limitFrom(" 30 ", 12), 30);
  assert.equal(limitFrom("0", 12), 0);
});

test("IPv6 addresses from one connection share a limit", () => {
  assert.equal(network("2001:db8:0:1::5"), network("2001:0db8:0000:0001:ffff:ffff:ffff:ffff"));
  assert.notEqual(network("2001:db8:0:1::5"), network("2001:db8:0:2::5"));
  assert.equal(network("::1"), "0:0:0:0::/64");
  assert.equal(network("::ffff:1.2.3.4"), "1.2.3.4");
  assert.equal(network("1.2.3.4"), "1.2.3.4");
});
