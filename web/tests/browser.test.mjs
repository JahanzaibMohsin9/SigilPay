import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "vite";
import { XLAYER_MAINNET } from "../src/lib/xlayer.js";
import { toCsv } from "../src/lib/download.js";
import { pack, savedList, storage, unpack } from "../src/lib/storage.js";
import { parseAndAuditRoster } from "../src/lib/merkle.js";
import { billNumber } from "../src/lib/live.js";
import {
  IDENTITY_KEY,
  commitPendingIdentity,
  createPendingIdentity,
  exportIdentityBackup,
  generateMLDSA65,
  loadOrCreateBrowserIdentity,
  pendingFingerprint,
  readIdentityBackup,
} from "../src/lib/pq.js";

function memoryStorage() {
  const items = new Map();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, String(value)),
    removeItem: (key) => void items.delete(key),
  };
}

const blocked = () => {
  throw new Error("SecurityError");
};

function withStorage(value, run) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value, configurable: true });
  try {
    return run();
  } finally {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  }
}

test("The browser's key survives a reload, and a damaged one is set aside instead of lost", () => {
  withStorage(memoryStorage(), () => {
    const first = loadOrCreateBrowserIdentity();
    assert.equal(first.kept, true);
    assert.equal(loadOrCreateBrowserIdentity().fingerprint, first.fingerprint);

    storage.set(IDENTITY_KEY, "{broken");
    assert.notEqual(loadOrCreateBrowserIdentity().fingerprint, first.fingerprint);
    assert.equal(storage.get(`${IDENTITY_KEY}.damaged`), "{broken");
  });
});

test("With storage blocked the app still gets a key, and says it wasn't kept", () => {
  withStorage({ getItem: blocked, setItem: blocked, removeItem: blocked }, () => {
    assert.equal(loadOrCreateBrowserIdentity().kept, false);
    assert.deepEqual(savedList("anything"), []);
    const fresh = createPendingIdentity();
    assert.equal(commitPendingIdentity(fresh).fingerprint, fresh.fingerprint);
  });
});

test("A replacement key is reused until it's taken up", () => {
  withStorage(memoryStorage(), () => {
    const fresh = createPendingIdentity();
    assert.equal(createPendingIdentity().fingerprint, fresh.fingerprint);
    assert.equal(commitPendingIdentity().fingerprint, fresh.fingerprint);
    assert.equal(pendingFingerprint(), "");
    assert.equal(loadOrCreateBrowserIdentity().fingerprint, fresh.fingerprint);
  });
});

test("Reading a key file never changes the browser's key, and a mismatched pair is refused", () => {
  withStorage(memoryStorage(), () => {
    const mine = loadOrCreateBrowserIdentity();
    const other = generateMLDSA65();
    assert.equal(readIdentityBackup(exportIdentityBackup(other)).fingerprint, other.fingerprint);
    const mixed = JSON.stringify({ publicKeyHex: mine.publicKeyHex, secretKeyHex: other.secretKeyHex });
    for (const bad of [mixed, "{}", "null", "not json"]) assert.throws(() => readIdentityBackup(bad));
    assert.equal(loadOrCreateBrowserIdentity().fingerprint, mine.fingerprint);
  });
});

test("Large numbers survive being saved", () => {
  const value = { a: 12345678901234567890n, b: [0n, { c: "12" }], d: 3 };
  assert.deepEqual(unpack(pack(value)), value);
  assert.equal(unpack("nonsense", "fallback"), "fallback");
  assert.equal(unpack(null, "fallback"), "fallback");
});

test("Names can't smuggle a formula into the links file", () => {
  assert.equal(toCsv([["a", "b"], ["=SUM(1)", 'say "hi", ok'], ["@x", "+1"]]), "a,b\r\n'=SUM(1),\"say \"\"hi\"\", ok\"\r\n'@x,'+1");
});

test("Only a real heading row is skipped, and quoted commas stay in the name", () => {
  const names = (csv) => parseAndAuditRoster(csv).recipients.map((r) => r.name);
  assert.deepEqual(names("Name,ID,Contact\nAmina,1"), ["Amina"]);
  assert.deepEqual(names("Handley,ID-7\nAmina,1"), ["Handley", "Amina"]);
  assert.deepEqual(names('"Hassan, Amina",1\n"Say ""hi""",2'), ["Hassan, Amina", 'Say "hi"']);
});

test("Lists saved before the format changed keep their claim codes", () => {
  const csv = '"Hassan, Amina",KOL-1\nLin Wei,KOL-2';
  const old = parseAndAuditRoster(csv, 7, 1, "0xabc", 1);
  assert.equal(old.recipients[0].refId, 'Amina"');
  // Worked out with the code this campaign format shipped with.
  assert.equal(old.merkleRoot, "0xe208cfa42092bcbf807b56a97aa37f23e2d2b6edaf15eee3d73a3af211e6d3e9");
});

test("Names in any alphabet are compared", () => {
  const { warnings } = parseAndAuditRoster("林伟,1\n林伟,2\n王芳,3\nJosé Álvarez,4\nJose Alvarez,5");
  assert.deepEqual(warnings.map((w) => w.rowIndex), [1, 4]);
});

test("A list of 3,000 people is checked quickly", () => {
  const csv = Array.from({ length: 3000 }, (_, i) => `Person ${(i * 7919).toString(36)} ${(i * 104729).toString(36)},ID-${i}`).join("\n");
  const started = performance.now();
  assert.equal(parseAndAuditRoster(`${csv}\nPerson zx 1q2w3e,A\nPersn zx 1q2w3,B`).warnings.at(-1).rowIndex, 3001);
  const took = performance.now() - started;
  assert.ok(took < 4000, `took ${Math.round(took)} ms`);
});

test("Bill numbers can't be guessed from the code and the time", () => {
  assert.notEqual(billNumber("123456"), billNumber("123456"));
});

test("The build lists every file it needs to run offline", async () => {
  const { output } = await build({ root: new URL("..", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"), logLevel: "silent", build: { write: false } });
  const sw = String(output.find((file) => file.fileName === "sw.js").source);
  assert.ok(!sw.includes("__"), "a placeholder is left in sw.js");
  const files = JSON.parse(sw.match(/FILES = (\[.*?\]);/)[1]);
  const names = output.map((file) => `/${file.fileName}`);
  for (const name of names.filter((n) => /\.(js|css|woff2)$/.test(n) && n !== "/sw.js")) assert.ok(files.includes(name), `${name} isn't stored`);
  for (const file of files.filter((n) => n.startsWith("/assets/"))) assert.ok(names.includes(file), `${file} doesn't exist`);
});

test("The site's security policy lets the app reach X Layer", () => {
  const { headers, rewrites } = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const policy = headers[0].headers.find((h) => h.key === "Content-Security-Policy").value;
  assert.ok(policy.includes(new URL(XLAYER_MAINNET.rpcUrl).origin));
  const rewritten = new RegExp(`^${rewrites[0].source}$`);
  assert.ok(rewritten.test("/anything"));
  // A missing script has to be a 404, not the home page under the script's name.
  assert.ok(!rewritten.test("/assets/gone.js") && !rewritten.test("/api/relay"));
});
