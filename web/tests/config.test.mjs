import test from "node:test";
import assert from "node:assert/strict";
import { build } from "vite";

test("Contract addresses set at build time reach the app", async () => {
  const settings = {
    VITE_SIGIL_VAULT_ADDRESS: "0x00000000000000000000000000000000000Va017",
    VITE_SIGIL_SBT_ADDRESS: "0x00000000000000000000000000000000000Sb700",
    VITE_XLAYER_RPC_URL: "https://rpc.example.test",
  };
  const before = { ...process.env };
  Object.assign(process.env, settings, { RELAYER_PRIVATE_KEY: "relayer-key-must-not-leak" });
  try {
    const { output } = await build({
      logLevel: "silent",
      configFile: false,
      build: { write: false, rollupOptions: { input: "src/lib/xlayer.js", preserveEntrySignatures: "strict", external: ["ethers", "react"] } },
    });
    const code = output.map((file) => file.code ?? "").join("\n");
    for (const value of Object.values(settings)) assert.ok(code.includes(value), `${value} is missing from the build`);
    assert.ok(!code.includes("relayer-key-must-not-leak"));
  } finally {
    process.env = before;
  }
});
