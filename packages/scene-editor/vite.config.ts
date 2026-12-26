import { defineConfig } from "vitest/config";

export default defineConfig({
  build: {
    sourcemap: true,
    lib: {
      entry: {
        index: "src/index.ts",
        "three-entry": "src/three-entry.ts",
        "element-entry": "src/element-entry.ts",
      },
      formats: ["es"],
    },
    rollupOptions: {
      external: ["three", /^three\//, "three-mesh-bvh", /^three-mesh-bvh\//, "zod"],
      output: {
        // Isolate optional decoder loaders into dedicated chunks so consumers
        // that never call `createLazyDecoders` or `createUniversalAssetLoader`
        // tree-shake them cleanly without pulling three's DRACO/KTX2 WASM URLs.
        manualChunks(id) {
          if (id.includes("/src/assets/lazy-decoders.")) return "lazy-decoders";
          if (id.includes("/src/assets/universal-asset-loader.")) return "universal-asset-loader";
          return undefined;
        },
      },
    },
  },
  test: {
    environment: "node",
    pool: "threads",
    // No `vi.mock` anywhere; per-file state lives in factory closures, and the
    // two happy-dom files still get their own environment (SSR test stays node).
    // Reusing workers cuts the ~62-file suite from ~34 s to ~12 s on this machine.
    isolate: false,
    include: ["test/**/*.test.ts"],
  },
});
