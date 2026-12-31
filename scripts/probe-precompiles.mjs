/**
 * Live read-only probe against X Layer Mainnet (Chain ID 196) Post-Quantum precompiles:
 *  - ML-DSA-65 (FIPS 204):       0x786c617965720000000000000000000000000100
 *  - SLH-DSA-SHA2-128s (FIPS 205): 0x786c617965720000000000000000000000000101
 *
 * Byte layouts mirror okx/xlayer-sdk (xlayer-pqc) byte-for-byte:
 *  - ML-DSA-65:       pk(1952) || sig(3309) || msg
 *  - SLH-DSA-SHA2-128s: pk(32) || msg(32) || sig(7856)
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { keccak256, toUtf8Bytes, hexlify, concat } from "ethers";

const RPC_URL = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
const ML_DSA_65_PRECOMPILE = "0x786c617965720000000000000000000000000100";
const SLH_DSA_PRECOMPILE = "0x786c617965720000000000000000000000000101";

async function rpcCall(method, params) {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(`${method} failed: ${JSON.stringify(json.error)}`);
  }
  return json.result;
}

function decodeBoolWord(hexResult) {
  if (!hexResult || hexResult === "0x") return null;
  const val = BigInt(hexResult);
  return val === 1n;
}

async function main() {
  const chainIdHex = await rpcCall("eth_chainId", []);
  const blockHex = await rpcCall("eth_blockNumber", []);
  console.log(`RPC: ${RPC_URL}`);
  console.log(`Chain ID: ${parseInt(chainIdHex, 16)} (${chainIdHex}) | Block: ${parseInt(blockHex, 16)}`);

  const digestHex = keccak256(toUtf8Bytes("SigilPay::XLayerMainnet::PQPrecompileProbe::v1"));
  const msg32 = new Uint8Array(Buffer.from(digestHex.slice(2), "hex"));

  // 1. ML-DSA-65 (FIPS 204)
  console.log("\n--- Testing ML-DSA-65 Precompile (0x786c61796572...0100) ---");
  const mlKeys = ml_dsa65.keygen();
  const mlSig = ml_dsa65.sign(msg32, mlKeys.secretKey);
  const mlLocal = ml_dsa65.verify(mlSig, msg32, mlKeys.publicKey);
  console.log(`Key sizes: pk=${mlKeys.publicKey.length}B, sig=${mlSig.length}B, msg=${msg32.length}B | local verify=${mlLocal}`);

  const mlInput = concat([mlKeys.publicKey, mlSig, msg32]);
  const mlValidRes = await rpcCall("eth_call", [{ to: ML_DSA_65_PRECOMPILE, data: mlInput }, "latest"]);
  const mlGas = await rpcCall("eth_estimateGas", [{ to: ML_DSA_65_PRECOMPILE, data: mlInput }]);

  // Tamper 1 byte in signature
  const tamperedMlSig = new Uint8Array(mlSig);
  tamperedMlSig[0] ^= 0xff;
  const mlTamperedInput = concat([mlKeys.publicKey, tamperedMlSig, msg32]);
  const mlInvalidRes = await rpcCall("eth_call", [{ to: ML_DSA_65_PRECOMPILE, data: mlTamperedInput }, "latest"]);

  console.log(`Mainnet valid result:    ${mlValidRes} => ${decodeBoolWord(mlValidRes)}`);
  console.log(`Mainnet tampered result: ${mlInvalidRes} => ${decodeBoolWord(mlInvalidRes)}`);
  console.log(`Estimated tx gas:        ${parseInt(mlGas, 16)}`);

  if (decodeBoolWord(mlValidRes) !== true || decodeBoolWord(mlInvalidRes) !== false) {
    throw new Error("ML-DSA-65 mainnet precompile probe mismatch!");
  }

  // 2. SLH-DSA-SHA2-128s (FIPS 205)
  console.log("\n--- Testing SLH-DSA-SHA2-128s Precompile (0x786c61796572...0101) ---");
  const slhKeys = slh_dsa_sha2_128s.keygen();
  const slhSig = slh_dsa_sha2_128s.sign(msg32, slhKeys.secretKey);
  const slhLocal = slh_dsa_sha2_128s.verify(slhSig, msg32, slhKeys.publicKey);
  console.log(`Key sizes: pk=${slhKeys.publicKey.length}B, msg=${msg32.length}B, sig=${slhSig.length}B | local verify=${slhLocal}`);

  const slhInput = concat([slhKeys.publicKey, msg32, slhSig]);
  const slhValidRes = await rpcCall("eth_call", [{ to: SLH_DSA_PRECOMPILE, data: slhInput }, "latest"]);
  const slhGas = await rpcCall("eth_estimateGas", [{ to: SLH_DSA_PRECOMPILE, data: slhInput }]);

  const tamperedSlhSig = new Uint8Array(slhSig);
  tamperedSlhSig[0] ^= 0xff;
  const slhTamperedInput = concat([slhKeys.publicKey, msg32, tamperedSlhSig]);
  const slhInvalidRes = await rpcCall("eth_call", [{ to: SLH_DSA_PRECOMPILE, data: slhTamperedInput }, "latest"]);

  console.log(`Mainnet valid result:    ${slhValidRes} => ${decodeBoolWord(slhValidRes)}`);
  console.log(`Mainnet tampered result: ${slhInvalidRes} => ${decodeBoolWord(slhInvalidRes)}`);
  console.log(`Estimated tx gas:        ${parseInt(slhGas, 16)}`);

  if (decodeBoolWord(slhValidRes) !== true || decodeBoolWord(slhInvalidRes) !== false) {
    throw new Error("SLH-DSA-SHA2-128s mainnet precompile probe mismatch!");
  }

  console.log("\nPASS: Both X Layer Mainnet PQ precompiles (ML-DSA-65 & SLH-DSA-SHA2-128s) verified live!");
}

main().catch((err) => {
  console.error("PROBE FAILED:", err);
  process.exit(1);
});
