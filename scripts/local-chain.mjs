/**
 * A local stand-in for X Layer, for trying the deploy, the proof run and the app for free.
 *
 *   npm run local-chain       (needs Foundry's anvil)
 *
 * It listens on http://127.0.0.1:8546 with chain ID 196. Direct calls to the signature
 * precompiles get a real answer. Inside contracts they always say yes, because anvil doesn't have
 * them, so use `npm run dry-run` to test the contracts against the real ones.
 */
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { getBytes } from "ethers";
import { verifyMLDSA65Local, verifySLHDSA128sLocal } from "../web/src/lib/pq.js";
import { PRECOMPILES } from "../web/src/lib/xlayer.js";

const NODE = "http://127.0.0.1:8545";
const PORT = 8546;
const bin = path.join(os.homedir(), ".foundry", "bin", process.platform === "win32" ? "anvil.exe" : "anvil");
const anvil = spawn(bin, ["--chain-id", "196", "--block-time", "1", "--gas-price", "20000000", "--silent"], { stdio: "inherit" });
const stop = () => (anvil.kill(), process.exit());
process.on("SIGINT", stop).on("SIGTERM", stop);
anvil.on("exit", (code) => process.exit(code ?? 0));

const ask = async (body) =>
  (await fetch(NODE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const word = (yes) => `0x${(yes ? "1" : "0").padStart(64, "0")}`;

function precompile({ to, data = "0x" }) {
  const address = to?.toLowerCase();
  if (address === PRECOMPILES.ML_DSA_65.toLowerCase()) {
    const b = getBytes(data);
    return word(b.length === 5293 && verifyMLDSA65Local(b.slice(0, 1952), b.slice(1952, 5261), b.slice(5261)));
  }
  if (address === PRECOMPILES.SLH_DSA_128S.toLowerCase()) {
    const b = getBytes(data);
    return word(b.length === 7920 && verifySLHDSA128sLocal(b.slice(0, 32), b.slice(32, 64), b.slice(64)));
  }
  return null;
}

async function answer(request) {
  const direct = request.method === "eth_call" && precompile(request.params[0]);
  return direct ? { jsonrpc: "2.0", id: request.id, result: direct } : ask(request);
}

for (let i = 0; ; i++) {
  try {
    for (const at of Object.values(PRECOMPILES)) {
      await ask({ jsonrpc: "2.0", id: 1, method: "anvil_setCode", params: [at, "0x60015f5260205ff3"] });
    }
    break;
  } catch (err) {
    if (i > 40) throw err;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

http
  .createServer(async (req, res) => {
    res.setHeader("access-control-allow-origin", "*").setHeader("access-control-allow-headers", "*");
    if (req.method === "OPTIONS") return res.end();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    try {
      const body = JSON.parse(Buffer.concat(chunks));
      const out = Array.isArray(body) ? await Promise.all(body.map(answer)) : await answer(body);
      res.setHeader("content-type", "application/json").end(JSON.stringify(out));
    } catch {
      res.writeHead(400).end();
    }
  })
  .listen(PORT, "127.0.0.1", () => console.log(`Local X Layer ready on http://127.0.0.1:${PORT}`));
