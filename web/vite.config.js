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

export default defineConfig({
  plugins: [react(), relayInDev],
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
