// @lovable.dev/vite-tanstack-config provides the TanStack Start, React, Tailwind,
// path-alias, and Nitro integrations. Keep the SSR server entry explicit.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  // Render runs a standard Node.js service, not a Cloudflare Workers runtime.
  nitro: { preset: "node-server" },
  tanstackStart: {
    server: { entry: "server" },
  },
});
