/**
 * Deploys SigilPassSBT and SigilVault with contracts/script/DeploySigilPay.s.sol, then writes
 * their addresses to deployment.mainnet.json.
 *
 *   npm run deploy:mainnet
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { JsonRpcProvider, Wallet, formatEther, getAddress } from "ethers";
import { CHAIN_ID, EXPLORER, ROOT, RPC_URL, readManifest, writeManifest } from "./lib/sigil.mjs";
import { confirm, needKey } from "./lib/ask.mjs";

const wallet = new Wallet(needKey("DEPLOYER_PRIVATE_KEY"), new JsonRpcProvider(RPC_URL, CHAIN_ID, { staticNetwork: true }));
const known = readManifest();
if (known.vaultAddress && !process.argv.includes("--again")) {
  console.log(`Already deployed: vault ${known.vaultAddress}, pass ${known.sbtAddress}.`);
  console.log("Add -- --again to deploy a new pair.");
  process.exit(0);
}

const balance = await wallet.provider.getBalance(wallet.address);
console.log(`Deployer ${wallet.address} holds ${formatEther(balance)} OKB.`);
if (balance === 0n) {
  console.error("Send a little OKB to that address on X Layer first. 0.05 OKB covers the deploy and the proof run.");
  process.exit(1);
}
await confirm("Deploy both contracts to X Layer Mainnet from this address?");

const installed = path.join(os.homedir(), ".foundry", "bin", process.platform === "win32" ? "forge.exe" : "forge");
const forge = fs.existsSync(installed) ? installed : "forge";
const run = (args) => spawnSync(forge, args, { cwd: path.join(ROOT, "contracts"), stdio: "inherit", env: process.env });

// The script reads the key from the environment, so it never shows up in a command line.
const { status } = run(["script", "script/DeploySigilPay.s.sol:DeploySigilPay", "--rpc-url", RPC_URL, "--broadcast", "--slow"]);
if (status !== 0) process.exit(status ?? 1);

const record = path.join(ROOT, `contracts/broadcast/DeploySigilPay.s.sol/${CHAIN_ID}/run-latest.json`);
const { transactions } = JSON.parse(fs.readFileSync(record, "utf8"));
const find = (name) => transactions.find((tx) => tx.contractName === name && tx.transactionType === "CREATE");
const [sbt, vault] = [find("SigilPassSBT"), find("SigilVault")];
writeManifest({
  network: "X Layer Mainnet",
  chainId: CHAIN_ID,
  deployedAt: new Date().toISOString(),
  vaultAddress: getAddress(vault.contractAddress),
  sbtAddress: getAddress(sbt.contractAddress),
  deployTransactions: { sigilPassSBT: sbt.hash, sigilVault: vault.hash },
});
console.log(`\nVault ${EXPLORER}/address/${vault.contractAddress}\nPass  ${EXPLORER}/address/${sbt.contractAddress}`);

if (!process.argv.includes("--no-verify")) {
  console.log("\nPublishing the source on Sourcify. OKLink shows it too if it imports from there.");
  for (const [at, name] of [
    [sbt.contractAddress, "src/SigilPassSBT.sol:SigilPassSBT"],
    [vault.contractAddress, "src/SigilVault.sol:SigilVault"],
  ]) {
    run(["verify-contract", at, name, "--chain", String(CHAIN_ID), "--verifier", "sourcify"]);
  }
}
console.log("\nNext: npm run proof:mainnet");
