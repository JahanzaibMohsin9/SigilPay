import test from "node:test";
import assert from "node:assert/strict";
import { hexlify } from "ethers";
import { decodeRecoveryCode, encodeRecoveryCode, newRecoveryEntropy, recoverySeed } from "../src/lib/recovery.js";
import { generateSLHDSA128s } from "../src/lib/pq.js";

const entropy = Uint8Array.from({ length: 24 }, (_, i) => i * 7 + 1);

test("Recovery code survives being written down and typed back", () => {
  const code = encodeRecoveryCode(entropy, 4_000_000_001n);
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){11}[0-9A-HJKMNP-TV-Z]{4}$/);
  const messy = ` ${code.toLowerCase().replaceAll("-", "  ").replaceAll("0", "o").replaceAll("1", "l")}\n`;
  for (const text of [code, messy]) {
    const back = decodeRecoveryCode(text);
    assert.equal(hexlify(back.entropy), hexlify(entropy));
    assert.equal(back.tokenId, 4_000_000_001n);
  }
  assert.deepEqual(decodeRecoveryCode(encodeRecoveryCode(new Uint8Array(24), 1)).tokenId, 1n);
});

test("Recovery code with any single wrong character is caught", () => {
  const code = encodeRecoveryCode(entropy, 7n);
  let missed = 0;
  let tried = 0;
  for (let i = 0; i < code.length; i++) {
    if (code[i] === "-") continue;
    for (const swap of "0123456789ABCDEFGHJKMNPQRSTVWXYZ") {
      if (swap === code[i]) continue;
      tried++;
      if (decodeRecoveryCode(code.slice(0, i) + swap + code.slice(i + 1))) missed++;
    }
  }
  assert.equal(tried, 48 * 31);
  assert.ok(missed <= 1, `${missed} mistakes slipped through`);
  for (const bad of ["", "ABCD", `${code}A`, code.replace(/.$/, "U"), null]) assert.equal(decodeRecoveryCode(bad), null);
});

test("Same code always gives the same recovery key", () => {
  const seed = recoverySeed(entropy);
  assert.equal(seed.length, 48);
  assert.equal(generateSLHDSA128s(seed).fingerprint, "0xb79e33edc66c3b2f572e4081dc8cd541576fae0797ffdc0fa144600469c8cc48");
  assert.notEqual(hexlify(recoverySeed(newRecoveryEntropy())), hexlify(seed));
});
