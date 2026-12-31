import fs from "node:fs";
import path from "node:path";
import { CHAIN_ID, EXPLORER, ROOT } from "./sigil.mjs";

const START = "<!-- mainnet:start -->";
const END = "<!-- mainnet:end -->";

/** Rewrites the part of the README between the two markers. */
export function writeGasTable(steps, manifest) {
  const file = path.resolve(ROOT, process.env.README_FILE || "README.md");
  const text = fs.readFileSync(file, "utf8");
  if (!text.includes(START) || !text.includes(END)) throw new Error("README.md has lost its mainnet markers.");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const address = (at) => `[\`${at}\`](${EXPLORER}/address/${at})`;
  const source = (at) => `[Sourcify](https://repo.sourcify.dev/${CHAIN_ID}/${at})`;
  const lines = [
    START,
    "",
    "| Contract | Address | Verified source |",
    "| --- | --- | --- |",
    `| SigilVault | ${address(manifest.vaultAddress)} | ${source(manifest.vaultAddress)} |`,
    `| SigilPassSBT | ${address(manifest.sbtAddress)} | ${source(manifest.sbtAddress)} |`,
    "",
    `Campaign No. ${manifest.demoCampaignId} is open to everyone. The access code is \`${manifest.demoAccessCode}\`.`,
    "",
    "Gas measured on X Layer Mainnet, with the transaction that used it:",
    "",
    "| Action | Gas | Transaction |",
    "| --- | ---: | --- |",
    ...steps.map((s) => `| ${s.label} | ${Number(s.gasUsed).toLocaleString("en-US")} | [${s.hash.slice(0, 10)}…](${EXPLORER}/tx/${s.hash}) |`),
    "",
    END,
  ];
  const [head, rest] = text.split(START);
  fs.writeFileSync(file, head + lines.join(eol) + rest.split(END)[1]);
}
