/**
 * Sets the live site's settings in Vercel from deployment.mainnet.json and .env.
 *
 *   npm run vercel:env
 *
 * The relayer key is piped straight to the Vercel CLI, so it is never shown or typed.
 */
import { spawnSync } from "node:child_process";
import { ROOT, readManifest } from "./lib/sigil.mjs";
import { confirm, needKey } from "./lib/ask.mjs";

const { vaultAddress, sbtAddress, demoCampaignId } = readManifest();
if (!demoCampaignId) {
  console.error("Run the proof first: npm run proof:mainnet");
  process.exit(1);
}
const relayer = needKey("RELAYER_PRIVATE_KEY");
if (process.env.DEPLOYER_PRIVATE_KEY && needKey("DEPLOYER_PRIVATE_KEY") === relayer) {
  console.error("The relayer must not use the deployer's key. Run: npm run relayer:new");
  process.exit(1);
}
const settings = {
  VITE_SIGIL_VAULT_ADDRESS: vaultAddress,
  VITE_SIGIL_SBT_ADDRESS: sbtAddress,
  VITE_DEMO_CAMPAIGN_ID: String(demoCampaignId),
  RELAYER_PRIVATE_KEY: relayer,
};
await confirm(`Set ${Object.keys(settings).join(", ")} for production in Vercel?`);

for (const [name, value] of Object.entries(settings)) {
  // --force replaces a value that is already there.
  const args = `env add ${name} production --force${name === "RELAYER_PRIVATE_KEY" ? " --sensitive" : ""}`;
  const { status } = spawnSync(`vercel ${args}`, { cwd: ROOT, input: value, shell: true, stdio: ["pipe", "inherit", "inherit"] });
  if (status !== 0) process.exit(status ?? 1);
}
console.log("\nSaved. The next production deploy uses them.");
