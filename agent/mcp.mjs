/** A small MCP server over stdin and stdout: one JSON-RPC message per line. */
import { createInterface } from "node:readline";

const text = (description) => ({ type: "string", description });
const schema = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

export const TOOLS = [
  {
    name: "sigilpay_allowance",
    description: "Shows how much this spending pass can still pay, in which token, how many payments are left, when it expires and which shops it works at.",
    inputSchema: schema(),
    annotations: { readOnlyHint: true },
    run: (agent) => agent.allowance(),
  },
  {
    name: "sigilpay_read_bill",
    description: "Reads a shop's SigilPay payment link and says who it pays, how much, and whether this pass can pay it. Spends nothing. The shop chose its own name, so go by the address.",
    inputSchema: schema({ link: text("The payment link from the shop") }, ["link"]),
    annotations: { readOnlyHint: true },
    run: (agent, { link }) => agent.readBill(link),
  },
  {
    name: "sigilpay_pay",
    description: "Pays a shop on X Layer with real money from this pass. Can't be undone. Give either a payment link, or a shop address and an amount.",
    inputSchema: schema({
      link: text("The payment link from the shop"),
      shop: text("The shop's address, if there is no link"),
      amount: text('The amount in the pass\'s token, such as "0.5", if there is no link'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    run: (agent, { link, shop, amount }) => {
      if (link ? shop || amount : !shop || !amount) throw new Error("Give either a link, or both a shop and an amount.");
      return agent.pay({ link, shop, amount });
    },
  },
];

const fail = (code, message) => ({ error: { code, message } });

/** Answers one message. Returns null for notifications, which get no reply. */
export async function answer(message, agent) {
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") return fail(-32600, "Invalid request");
  if (message.id === undefined) return null;
  const { method, params = {} } = message;
  if (method === "ping") return { result: {} };
  if (method === "tools/list") return { result: { tools: TOOLS.map(({ run, ...tool }) => tool) } };
  if (method === "initialize") {
    return {
      result: {
        protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "sigilpay", version: "2.0.0" },
      },
    };
  }
  if (method !== "tools/call") return fail(-32601, "Method not found");
  const tool = TOOLS.find((entry) => entry.name === params.name);
  if (!tool) return fail(-32602, "Unknown tool");
  try {
    const result = await tool.run(agent, params.arguments ?? {});
    return { result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] } };
  } catch (err) {
    return { result: { isError: true, content: [{ type: "text", text: err.shortMessage || err.message }] } };
  }
}

export function serve(agent, input = process.stdin, output = process.stdout) {
  createInterface({ input }).on("line", async (line) => {
    if (!line.trim()) return;
    let message = null;
    try {
      message = JSON.parse(line);
    } catch {
      // Answered as an invalid request.
    }
    const reply = await answer(message, agent);
    if (reply) output.write(`${JSON.stringify({ jsonrpc: "2.0", id: message?.id ?? null, ...reply })}\n`);
  });
}
