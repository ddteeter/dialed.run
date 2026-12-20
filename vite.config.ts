import { defineConfig } from "vite";
import { devtools } from "@tanstack/devtools-vite";

import { tanstackStart } from "@tanstack/react-start/plugin/vite";

import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  build: {
    /**
     * Each environment's output gets `.vite/license.json`: every package an
     * emitted chunk holds a module of, with its licence file's text. It is
     * what `/open-source` lists (design 151), read by
     * `scripts/open-source-list.ts` at `postbuild` — what the bundles hold,
     * which the lockfile could only over-approximate.
     */
    license: { fileName: ".vite/license.json" },
  },
  server: {
    watch: {
      /**
       * `.wrangler/state` is tens of megabytes of local D1/R2/KV SQLite
       * inside the project root, and it is not source. Watching it is
       * wasted work on every write the app makes.
       *
       * **It is not a fix for R-57 and no version of this comment should
       * claim one.** Vite's watcher was never the mechanism, and neither
       * is the Cloudflare plugin's: the plugin's only `watcher.on("change")`
       * handler restarts on config paths, `.dev.vars` and assets config,
       * and on nothing else — so it does not react to its own persist path
       * either. See R-57 for what that leaves.
       *
       * Vite prepends its own ignores (`.git`, `node_modules`, the cache
       * dir and `test-results`), so this adds to them rather than
       * replacing them.
       */
      // `ios/` (design 375): the iOS app, whose builds write SwiftPM's
      // `.build/` and DerivedData inside the project root.
      ignored: ["**/.wrangler/**", "**/ios/**"],
    },
  },
  plugins: [
    devtools(),
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
});

export default config;
