import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/** Runs api/relay.js during `npm run dev`, the way Vercel does in production. */
const relayInDev = {
  name: "sigilpay-relay-dev",
  configureServer(server) {
    server.middlewares.use("/api/relay", async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      try {
        req.body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
      } catch {
        req.body = undefined;
      }
      res.status = (code) => Object.assign(res, { statusCode: code });
      res.json = (body) => res.setHeader("content-type", "application/json").end(JSON.stringify(body));
      const { default: handler } = await import("./api/relay.js");
      await handler(req, res);
    });
  },
};

const near = (path) => new URL(path, import.meta.url);
const vercel = JSON.parse(readFileSync(near("./vercel.json"), "utf8"));
const siteHeaders = Object.fromEntries(vercel.headers[0].headers.map(({ key, value }) => [key, value]));

/** Writes dist/sw.js with the names of the files this build made, so the app works offline after one visit. */
const offline = {
  name: "sigilpay-offline",
  apply: "build",
  enforce: "post",
  generateBundle(_, bundle) {
    // Browsers that run this app all read woff2, so the older font files aren't worth storing.
    const built = Object.keys(bundle).filter((name) => name.startsWith("assets/") && !name.endsWith(".woff"));
    const files = ["/index.html", "/logo.svg", "/favicon.svg", "/manifest.webmanifest", ...built.sort().map((name) => `/${name}`)];
    const source = readFileSync(near("./sw.js"), "utf8");
    const version = createHash("sha256").update(source).update(files.join()).digest("hex").slice(0, 12);
    this.emitFile({
      type: "asset",
      fileName: "sw.js",
      source: source.replace("__VERSION__", version).replace("__FILES__", JSON.stringify(files)),
    });
  },
};

/** The site's security policy names the one RPC it may call. Stops a deploy that would be cut off from X Layer. */
const rpcAllowed = {
  name: "sigilpay-rpc-allowed",
  apply: "build",
  configResolved({ env }) {
    const url = env.VITE_XLAYER_RPC_URL;
    if (!process.env.VERCEL || !url) return;
    if (!siteHeaders["Content-Security-Policy"].includes(new URL(url).origin)) {
      throw new Error(`Add ${new URL(url).origin} to connect-src in web/vercel.json, or browsers will block it.`);
    }
  },
};

export default defineConfig({
  plugins: [react(), relayInDev, offline, rpcAllowed],
  // `npm run preview` serves the build under the same policy as the live site.
  preview: { headers: siteHeaders },
  server: {
    port: 5173,
  },
  build: {
    target: "es2022",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react")) return "react";
          if (id.includes("node_modules/ethers")) return "ethers";
          if (id.includes("node_modules/@noble")) return "pqc";
        },
      },
    },
  },
});
