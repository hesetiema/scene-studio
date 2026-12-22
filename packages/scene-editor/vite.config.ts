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
