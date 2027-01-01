import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "@babel/parser";
import zh from "../src/lib/zh.js";

const root = new URL("../src/", import.meta.url);
const files = ["App.jsx", ...["components", "lib"].flatMap((d) => readdirSync(new URL(d, root)).map((f) => `${d}/${f}`))].filter(
  (f) => /\.jsx?$/.test(f) && f !== "lib/zh.js"
);

/** Text that is the same in every language. */
const SAME = new Set(["SigilPay", "EN", "中文", "Telegram", "OKB", "USDT", "USDG", "https://", "SIGIL-…", "SIGILPAY-APPROVAL.…", "切换到中文", "Switch to English", "X Layer"]);
const VISIBLE_PROPS = new Set(["label", "title", "hint", "error", "alt", "aria-label", "failTitle", "sigilLabel", "kind", "placeholder"]);
const hasWords = (text) => /[A-Za-z]{2}/.test(text) && !/^0x/.test(text) && !SAME.has(text);

function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc") continue;
    for (const child of Array.isArray(value) ? value : [value]) if (child?.type) walk(child, visit);
  }
}

/** Plain strings a prop could end up showing, looking through `a ? b : c` and `a || b`. */
function shownStrings(node) {
  if (!node) return [];
  if (node.type === "StringLiteral") return [node.value];
  if (node.type === "TemplateLiteral") return node.quasis.map((q) => q.value.cooked);
  if (node.type === "JSXExpressionContainer") return shownStrings(node.expression);
  if (node.type === "ConditionalExpression") return [...shownStrings(node.consequent), ...shownStrings(node.alternate)];
  if (node.type === "LogicalExpression") return [...shownStrings(node.left), ...shownStrings(node.right)];
  return [];
}

const used = new Set();
const loose = [];
for (const file of files) {
  const ast = parse(readFileSync(new URL(file, root), "utf8"), { sourceType: "module", plugins: ["jsx"] });
  walk(ast.program, (node) => {
    const at = `${file}:${node.loc.start.line}`;
    if (node.type === "CallExpression" && ["t", "k"].includes(node.callee.name)) {
      const [arg] = node.arguments;
      if (arg.type === "StringLiteral") used.add(arg.value);
      else if (arg.type === "TemplateLiteral") loose.push(`${at} t() needs a plain string`);
    }
    if (node.type === "JSXText" && hasWords(node.value.trim())) loose.push(`${at} ${node.value.trim()}`);
    if (node.type === "JSXElement" || node.type === "JSXFragment") {
      for (const child of node.children) {
        if (child.type !== "JSXExpressionContainer") continue;
        for (const s of shownStrings(child)) if (hasWords(s.trim())) loose.push(`${at} ${s}`);
      }
    }
    if (node.type === "JSXAttribute" && VISIBLE_PROPS.has(node.name.name)) {
      for (const s of shownStrings(node.value)) if (hasWords(s)) loose.push(`${at} ${s}`);
    }
  });
}
// Wallet names come from xlayer.js as data.
used.add("OKX Wallet").add("Browser Wallet");

const blanks = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test("Every visible string goes through the translator", () => {
  assert.deepEqual([...new Set(loose)], []);
});

test("Every string has a Chinese version with the same blanks", () => {
  assert.deepEqual([...used].filter((s) => !zh[s]), []);
  for (const [en, cn] of Object.entries(zh)) assert.deepEqual(blanks(cn), blanks(en), en);
});

test("No Chinese string is left over from text that has gone", () => {
  assert.deepEqual(Object.keys(zh).filter((s) => !used.has(s)), []);
});
