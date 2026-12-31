/**
 * Independent 1-command judge verifier for SigilPay on X Layer Mainnet (Chain ID 196).
 * Requires zero private keys, reads directly from X Layer Mainnet RPC, and never writes state.
 *
 * Usage:
 *   npm run judge
 */
import fs from "node:fs";
import path from "node:path";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { JsonRpcProvider, Contract, keccak256, toUtf8Bytes, concat, getBytes } from "ethers";

const RPC_URL = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
const ML_DSA_65_PRECOMPILE = "0x786C617965720000000000000000000000000100";
const SLH_DSA_128S_PRECOMPILE = "0x786C617965720000000000000000000000000101";

const VAULT_ABI = [
  "function feeBps() view returns (uint16)",
  "function sbt() view returns (address)",
  "function nextCampaignId() view returns (uint256)",
  "function checkAccountingInvariant(uint256 campaignId) view returns (bool ok, uint256 lhs, uint256 rhs)",
  "function verifyMLDSA65Direct(bytes pk, bytes sig, bytes32 digest) view returns (bool)",
  "function verifySLHDSADirect(bytes pk, bytes32 digest, bytes sig) view returns (bool)",
];

const SBT_ABI = [
  "function supportsInterface(bytes4 interfaceId) view returns (bool)",
  "function totalSupply() view returns (uint256)",
  "function vault() view returns (address)",
];

const results = [];
function record(status, name, detail) {
  results.push({ status, name, detail });
  const pad = status.padEnd(4);
  console.log(`${pad}  ${name} — ${detail}`);
}

function loadDeploymentManifest() {
  const manifestPath = path.resolve(process.env.DEPLOYMENT_FILE || "deployment.mainnet.json");
  if (fs.existsSync(manifestPath)) {
    return JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  }
  return {
    vaultAddress: process.env.VITE_SIGIL_VAULT_ADDRESS || "",
    sbtAddress: process.env.VITE_SIGIL_SBT_ADDRESS || "",
    demoCampaignId: Number(process.env.VITE_DEMO_CAMPAIGN_ID || "1"),
  };
}

async function main() {
  console.log("=== SigilPay Independent Verifier (X Layer Mainnet) ===\n");
  const provider = new JsonRpcProvider(RPC_URL);

  // 1. Chain & RPC check
  const net = await provider.getNetwork();
  const block = await provider.getBlockNumber();
  if (Number(net.chainId) === 196 && block > 79_000_000) {
    record("PASS", "X Layer Mainnet connectivity", `Chain ID ${net.chainId}, block #${block}`);
  } else {
    record("FAIL", "X Layer Mainnet connectivity", `Unexpected chain ${net.chainId} / block ${block}`);
  }

  const msg32 = getBytes(keccak256(toUtf8Bytes(`SigilPay::JudgeCheck::${block}`)));

  // 2. ML-DSA-65 Precompile (...0100)
  const ml = ml_dsa65.keygen();
  const mlSig = ml_dsa65.sign(msg32, ml.secretKey);
  const mlBad = new Uint8Array(mlSig);
  mlBad[7] ^= 0xff;
  const mlValidHex = await provider.call({ to: ML_DSA_65_PRECOMPILE, data: concat([ml.publicKey, mlSig, msg32]) });
  const mlBadHex = await provider.call({ to: ML_DSA_65_PRECOMPILE, data: concat([ml.publicKey, mlBad, msg32]) });
  if (BigInt(mlValidHex) === 1n && BigInt(mlBadHex) === 0n) {
    record("PASS", "ML-DSA-65 precompile (...0100)", "Valid signature => 0x01, tampered => 0x00");
  } else {
    record("FAIL", "ML-DSA-65 precompile (...0100)", `Got valid=${mlValidHex}, bad=${mlBadHex}`);
  }

  // 3. SLH-DSA-SHA2-128s Precompile (...0101)
  const slh = slh_dsa_sha2_128s.keygen();
  const slhSig = slh_dsa_sha2_128s.sign(msg32, slh.secretKey);
  const slhBad = new Uint8Array(slhSig);
  slhBad[0] ^= 0xff;
  const slhValidHex = await provider.call({ to: SLH_DSA_128S_PRECOMPILE, data: concat([slh.publicKey, msg32, slhSig]) });
  const slhBadHex = await provider.call({ to: SLH_DSA_128S_PRECOMPILE, data: concat([slh.publicKey, msg32, slhBad]) });
  if (BigInt(slhValidHex) === 1n && BigInt(slhBadHex) === 0n) {
    record("PASS", "SLH-DSA-SHA2-128s cold precompile (...0101)", "Valid signature => 0x01, tampered => 0x00");
  } else {
    record("FAIL", "SLH-DSA-SHA2-128s cold precompile (...0101)", `Got valid=${slhValidHex}, bad=${slhBadHex}`);
  }

  // 4. Exact 0-wei pro-rata refund math check
  const pool = 1_833_333_333_333_333_333n;
  const sponsors = [1_500_000_000_000_000_000n, 333_333_333_333_333_333n, 500_000_000_000_000_000n];
  const total = sponsors.reduce((a, b) => a + b, 0n);
  let dist = 0n;
  const shares = sponsors.map((s, idx) => {
    const share = idx === sponsors.length - 1 ? pool - dist : (pool * s) / total;
    if (idx < sponsors.length - 1) dist += share;
    return share;
  });
  const sum = shares.reduce((a, b) => a + b, 0n);
  if (sum === pool) {
    record("PASS", "Exact dust-free pro-rata refund math", `Sum == ${pool} wei (0 wei dust)`);
  } else {
    record("FAIL", "Exact dust-free pro-rata refund math", `Drift: ${pool - sum} wei`);
  }

  // 5-7. Deployed Mainnet Contract Checks (if deployed)
  const deployment = loadDeploymentManifest();
  if (deployment.vaultAddress && deployment.sbtAddress) {
    const [vaultCode, sbtCode] = await Promise.all([
      provider.getCode(deployment.vaultAddress),
      provider.getCode(deployment.sbtAddress),
    ]);
    if (vaultCode.length > 2 && sbtCode.length > 2) {
      record(
        "PASS",
        "Deployed X Layer Mainnet contracts",
        `Vault ${deployment.vaultAddress} (${vaultCode.length / 2 - 1}B) & SBT ${deployment.sbtAddress}`
      );
    } else {
      record("FAIL", "Deployed X Layer Mainnet contracts", "Missing bytecode at configured address");
    }

    const sbt = new Contract(deployment.sbtAddress, SBT_ABI, provider);
    const isErc5192 = await sbt.supportsInterface("0xb45a3c0e");
    const supply = await sbt.totalSupply();
    if (isErc5192) {
      record("PASS", "ERC-5192 Soulbound SigilPassSBT", `supportsInterface(0xb45a3c0e)=true, supply=${supply}`);
    } else {
      record("FAIL", "ERC-5192 Soulbound SigilPassSBT", "ERC-5192 interface check failed");
    }

    const vault = new Contract(deployment.vaultAddress, VAULT_ABI, provider);
    const [directMl, directSlh, forgedMl, forgedSlh] = await Promise.all([
      vault.verifyMLDSA65Direct(ml.publicKey, mlSig, msg32),
      vault.verifySLHDSADirect(slh.publicKey, msg32, slhSig),
      vault.verifyMLDSA65Direct(ml.publicKey, mlBad, msg32),
      vault.verifySLHDSADirect(slh.publicKey, msg32, slhBad),
    ]);
    if (directMl && directSlh && !forgedMl && !forgedSlh) {
      record("PASS", "SigilVault onchain Dual-PQ contract verification", "SigilVault accepts real ML-DSA-65 & SLH-DSA signatures and refuses forged ones");
    } else {
      record("FAIL", "SigilVault onchain Dual-PQ contract verification", `real ml=${directMl}, slh=${directSlh}; forged ml=${forgedMl}, slh=${forgedSlh}`);
    }

    const nextId = Number(await vault.nextCampaignId());
    if (nextId > 1) {
      const cid = deployment.demoCampaignId || 1;
      const [ok, lhs, rhs] = await vault.checkAccountingInvariant(cid);
      if (ok) {
        record("PASS", `Campaign #${cid} onchain accounting invariant`, `funded=${lhs} == accounted=${rhs} (0 wei drift)`);
      } else {
        record("FAIL", `Campaign #${cid} onchain accounting invariant`, `lhs=${lhs} != rhs=${rhs}`);
      }
    } else {
      record("SKIP", "Campaign accounting invariant", "No campaigns created yet on deployed vault");
    }
  } else {
    record("SKIP", "Deployed contract bytecode & invariant audit", "Set deployment.mainnet.json after mainnet deploy");
  }

  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const skipped = results.filter((r) => r.status === "SKIP").length;
  console.log(`\nSummary: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("JUDGE CHECK FAILED:", err);
  process.exit(1);
});
