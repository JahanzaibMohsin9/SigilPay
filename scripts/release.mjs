/**
 * Puts a new version of the contracts and the site live, in one go:
 *
 *   npm run release
 *
 * It tests everything, deploys the contracts, sends one real transaction for each feature, points
 * the live site at the new addresses, and pushes the updated records so the site rebuilds.
 * It can be run again if it stops partway. Nothing that already worked is paid for twice.
 */
import { spawnSync } from "node:child_process";
import { EXPLORER, ROOT, VAULT_VERSION, readManifest, versionOf } from "./lib/sigil.mjs";
import { confirm, needKey } from "./lib/ask.mjs";

const RECORDS = ["deployment.mainnet.json", "README.md", "docs/JUDGES.md"];

function run(label, command, { quiet = false } = {}) {
  process.stdout.write(quiet ? `${label}… ` : `\n== ${label} ==\n`);
  const { status, stdout, stderr } = spawnSync(command, { cwd: ROOT, shell: true, encoding: "utf8", stdio: quiet ? "pipe" : "inherit" });
  if (status !== 0) {
    if (quiet) console.log(`failed\n${stdout}\n${stderr}`);
    console.error(`\nStopped at "${label}". Fix it, then run npm run release again.`);
    process.exit(status ?? 1);
  }
  if (quiet) console.log("ok");
  return stdout?.trim();
}
const git = (args) => {
  const { status, stdout, stderr } = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  if (status !== 0) {
    console.error(stderr);
    process.exit(status ?? 1);
  }
  return stdout.trim();
};

needKey("DEPLOYER_PRIVATE_KEY");
needKey("RELAYER_PRIVATE_KEY");
if (git(["branch", "--show-current"]) !== "main") {
  console.error("Switch to main first. The live site is built from it.");
  process.exit(1);
}
const loose = git(["status", "--porcelain"])
  .split("\n")
  .filter((line) => line && !RECORDS.includes(line.replace(/^\s*\S+\s+/, "")));
if (loose.length) {
  console.error(`Commit these first, so what goes live is what was tested:\n${loose.join("\n")}`);
  process.exit(1);
}
run("Check the Vercel sign-in", "vercel whoami", { quiet: true });

if (!process.argv.includes("--skip-tests")) {
  run("Test the contracts", "npm run contracts:test --silent", { quiet: true });
  run("Test the site and relayer", "npm run web:test --silent", { quiet: true });
  run("Test the agent tool", "npm run agent:test --silent", { quiet: true });
  run("Build the site", "npm run web:build --silent", { quiet: true });
  run("Try every action on X Layer without sending it", "npm run dry-run --silent", { quiet: true });
}

const { vaultAddress } = readManifest();
const live = vaultAddress ? await versionOf(vaultAddress) : 0;
if (live < VAULT_VERSION) {
  // This asks before it deploys.
  run("Deploy the contracts", "npm run deploy:mainnet -- --again");
  const now = readManifest().vaultAddress;
  if (now === vaultAddress) process.exit(0);
} else {
  console.log(`\nVersion ${live} is already deployed at ${vaultAddress}.`);
}
run("Use every feature once", "npm run proof:mainnet");
run("Check it independently", "npm run judge");
run("Point the live site at it", "npm run vercel:env");

if (git(["status", "--porcelain", "--", ...RECORDS])) {
  git(["add", "--", ...RECORDS]);
  git(["commit", "-m", `chore: record the version ${VAULT_VERSION} contracts on X Layer Mainnet`, "--", ...RECORDS]);
}
await confirm("Push main to GitHub, so the live site rebuilds with the new contracts?");
git(["push", "origin", "main"]);
console.log(`\nReleased. Vault: ${EXPLORER}/address/${readManifest().vaultAddress}`);
console.log(`Records are in ${RECORDS.join(", ")}. Give the site a minute or two to rebuild.`);
