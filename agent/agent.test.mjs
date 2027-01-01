import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { TOOLS, answer } from "./mcp.mjs";
import { PassAgent } from "./pass-agent.mjs";
import { generateMLDSA65 } from "../web/src/lib/pq.js";

const ask = (method, params, agent = {}) => answer({ jsonrpc: "2.0", id: 1, method, params }, agent);
const key = generateMLDSA65();
const file = (extra = {}) =>
  JSON.stringify({
    kind: "spending-pass",
    vault: "0x00000000000000000000000000000000000051A1",
    passId: `0x${"11".repeat(32)}`,
    publicKeyHex: key.publicKeyHex,
    secretKeyHex: `0x${Buffer.from(key.secretKey).toString("hex")}`,
    relay: "https://x.test/api/relay",
    ...extra,
  });

test("The MCP server introduces itself and lists its tools", async () => {
  const { result } = await ask("initialize", { protocolVersion: "2025-03-26" });
  assert.equal(result.protocolVersion, "2025-03-26");
  assert.equal((await ask("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion, "2025-06-18");
  const { tools } = (await ask("tools/list")).result;
  assert.deepEqual(tools.map((t) => t.name), ["sigilpay_allowance", "sigilpay_read_bill", "sigilpay_pay"]);
  assert.ok(tools.every((t) => !t.run && t.inputSchema.type === "object"));
  assert.equal(await answer({ jsonrpc: "2.0", method: "notifications/initialized" }, {}), null);
  assert.equal((await ask("nope")).error.code, -32601);
  assert.equal((await ask("tools/call", { name: "nope" })).error.code, -32602);
  assert.equal((await answer(null, {})).error.code, -32600);
});

test("The pay tool needs a link, or a shop with an amount, and reports refusals", async () => {
  const calls = [];
  const agent = { pay: async (request) => (calls.push(request), { paid: "1" }) };
  const pay = async (args) => (await ask("tools/call", { name: "sigilpay_pay", arguments: args }, agent)).result;
  assert.equal(JSON.parse((await pay({ link: "l" })).content[0].text).paid, "1");
  await pay({ shop: "s", amount: "1" });
  for (const bad of [{}, { shop: "s" }, { amount: "1" }, { link: "l", amount: "1" }]) assert.equal((await pay(bad)).isError, true);
  assert.equal(calls.length, 2);
  const broken = { pay: async () => Promise.reject(new Error("This pass has expired.")) };
  const { result } = await ask("tools/call", { name: "sigilpay_pay", arguments: { link: "l" } }, broken);
  assert.deepEqual([result.isError, result.content[0].text], [true, "This pass has expired."]);
  assert.equal(TOOLS.length, 3);
});

test("A pass file only opens if it's whole, and its key can't be read back", () => {
  const agent = new PassAgent(file());
  // The first 32 bytes of an ML-DSA secret key are public, so this looks further in.
  const secret = JSON.parse(file()).secretKeyHex.slice(200, 400);
  assert.ok(!JSON.stringify(agent, (k, v) => (k === "provider" || k === "vault" ? undefined : v)).includes(secret));
  assert.throws(() => new PassAgent(file({ kind: "identity" })), /spending pass/);
  assert.throws(() => new PassAgent(file({ relay: "http://evil.test/api/relay" })), /https/);
  assert.throws(() => new PassAgent(file({ publicKeyHex: generateMLDSA65().publicKeyHex })));
  assert.ok(new PassAgent(file({ relay: "http://localhost:5173/api/relay" })));
});

test("The MCP config in the README starts the server", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  const { command, args } = JSON.parse(/```json\s*(\{\s*"mcpServers"[\s\S]*?)```/.exec(readme)[1]).mcpServers.sigilpay;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sigilpay-"));
  try {
    const pass = path.join(dir, "pass.json");
    fs.writeFileSync(pass, file());
    const real = args.map((arg) => arg.replace("/path/to/SigilPay", root).replace("/path/to/sigilpay-pass.json", pass));
    assert.equal(command, "node");
    const input = `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`;
    const { stdout, stderr } = spawnSync(process.execPath, real, { input, encoding: "utf8", timeout: 20_000 });
    assert.equal(stdout && JSON.parse(stdout).result.tools.length, TOOLS.length, stderr);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
