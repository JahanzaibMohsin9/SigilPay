import fs from "node:fs";
import path from "node:path";
import { CHAIN_ID, EXPLORER, ROOT, VAULT_VERSION } from "./sigil.mjs";

const START = "<!-- mainnet:start -->";
const END = "<!-- mainnet:end -->";

const swap = (file, edits) => {
  let text = fs.readFileSync(file, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  for (const [pattern, lines] of edits) {
    if (!pattern.test(text)) throw new Error(`${path.basename(file)} has lost the part that matches ${pattern}.`);
    text = text.replace(pattern, () => [lines].flat().join(eol));
  }
  fs.writeFileSync(file, text);
};
const address = (at) => `[\`${at}\`](${EXPLORER}/address/${at})`;
const source = (at) => `[Sourcify](https://repo.sourcify.dev/${CHAIN_ID}/${at})`;
const contracts = ({ vaultAddress, sbtAddress }) => [
  "| Contract | Address | Verified source |",
  "| --- | --- | --- |",
  `| SigilVault | ${address(vaultAddress)} | ${source(vaultAddress)} |`,
  `| SigilPassSBT | ${address(sbtAddress)} | ${source(sbtAddress)} |`,
];

/** Rewrites the parts of the README and the judges' page that depend on what's deployed. */
export function writeGasTable(steps, manifest) {
  swap(path.resolve(ROOT, process.env.README_FILE || "README.md"), [
    [
      /<!-- mainnet:start -->[\s\S]*<!-- mainnet:end -->/,
      [
        START,
        "",
        ...contracts(manifest),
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
      ],
    ],
    [
      /<!-- version:start -->[\s\S]*<!-- version:end -->/,
      [
        "<!-- version:start -->",
        "",
        `> **Version ${VAULT_VERSION} is live**, built from the source in this repository. It hasn't had an independent audit, so only put in what you can afford to lose.`,
        "",
        "<!-- version:end -->",
      ],
    ],
  ]);
  // A rehearsal writes to a copy of the README and leaves the judges' page alone.
  if (process.env.README_FILE && !process.env.JUDGES_FILE) return;
  swap(path.resolve(ROOT, process.env.JUDGES_FILE || "docs/JUDGES.md"), [
    [/<!-- contracts:start -->[\s\S]*<!-- contracts:end -->/, ["<!-- contracts:start -->", "", ...contracts(manifest), "", "<!-- contracts:end -->"]],
    [/"to":"0x[0-9a-fA-F]{40}"/, `"to":"${manifest.vaultAddress}"`],
  ]);
}
