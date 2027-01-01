/**
 * Spend from a pass file on the command line, or hand it to an AI agent as an MCP server.
 *
 *   node agent/cli.mjs pass.json                       what the pass can still spend
 *   node agent/cli.mjs pass.json bill <link>           what a payment link asks for
 *   node agent/cli.mjs pass.json pay <link>            pay it
 *   node agent/cli.mjs pass.json pay <shop> <amount>   pay an address
 *   node agent/cli.mjs pass.json mcp                   run as an MCP server
 */
import fs from "node:fs";
import { PassAgent } from "./pass-agent.mjs";
import { serve } from "./mcp.mjs";

const [file = process.env.SIGILPAY_PASS, command = "allowance", ...rest] = process.argv.slice(2);
const usage = "Usage: node agent/cli.mjs <pass file> [allowance | bill <link> | pay <link> | pay <shop> <amount> | mcp]";

try {
  if (!file || !fs.existsSync(file)) throw new Error(file ? `There's no file at ${file}.\n${usage}` : usage);
  const agent = new PassAgent(fs.readFileSync(file, "utf8"), {
    rpcUrl: process.env.XLAYER_RPC_URL || undefined,
    relay: process.env.SIGILPAY_RELAY || undefined,
  });
  if (command === "mcp") serve(agent);
  else {
    const jobs = {
      allowance: () => agent.allowance(),
      bill: () => agent.readBill(rest[0]),
      pay: () => agent.pay(rest.length > 1 ? { shop: rest[0], amount: rest[1] } : { link: rest[0] }),
    };
    if (!Object.hasOwn(jobs, command)) throw new Error(usage);
    console.log(JSON.stringify(await jobs[command](), null, 2));
  }
} catch (err) {
  console.error(err.shortMessage || err.message);
  process.exitCode = 1;
}
