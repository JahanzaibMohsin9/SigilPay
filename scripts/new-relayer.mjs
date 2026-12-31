/**
 * Makes a wallet that only pays gas for /api/relay and saves its key in .env.
 *
 *   npm run relayer:new
 */
import fs from "node:fs";
import path from "node:path";
import { Wallet } from "ethers";
import { ROOT } from "./lib/sigil.mjs";

const file = path.join(ROOT, ".env");
const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
const line = /^RELAYER_PRIVATE_KEY=(.*)$/m;
const current = text.match(line)?.[1].trim();
if (current) {
  console.log(`.env already has a relayer: ${new Wallet(current.startsWith("0x") ? current : `0x${current}`).address}`);
} else {
  const wallet = Wallet.createRandom();
  const entry = `RELAYER_PRIVATE_KEY=${wallet.privateKey}`;
  fs.writeFileSync(file, line.test(text) ? text.replace(line, entry) : `${text.replace(/\s*$/, "\n")}${entry}\n`);
  console.log(`New relayer: ${wallet.address}\nIts key is in .env. Keep only a little OKB there.`);
}
