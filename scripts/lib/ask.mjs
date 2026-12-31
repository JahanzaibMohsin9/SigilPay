import readline from "node:readline/promises";
import { isHexString } from "ethers";

/** Reads a private key from the environment without ever printing it. */
export function needKey(name) {
  const raw = (process.env[name] || "").trim();
  const key = raw.startsWith("0x") ? raw : `0x${raw}`;
  if (!isHexString(key, 32)) {
    console.error(`${name} is missing from .env, or isn't a 32-byte hex key.`);
    process.exit(1);
  }
  // Foundry's envUint needs the 0x.
  process.env[name] = key;
  return key;
}

/** Stops unless the person types yes, or passed --yes. */
export async function confirm(question) {
  if (process.argv.includes("--yes")) return;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} Type yes to go ahead: `);
  rl.close();
  if (answer.trim().toLowerCase() !== "yes") {
    console.log("Stopped. Nothing was sent.");
    process.exit(0);
  }
}
