import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const pkg = (path: string) =>
  fileURLToPath(new URL(`../../packages/scene-editor/src/${path}`, import.meta.url));

/**
 * The icon layer under `src/vent/graph/` is framework-free by construction: it
 * knows rectangles, weights and a projection callback, and nothing about three
 * or the DOM. Only the DOM media needs a document, so the rest is tested here in
 * plain node — no browser, no SwiftShader, no flake.
 *
 * Resolution mirrors `vite.config.ts` (and `tsconfig.json` paths): the workspace
 * package's `exports` point at `dist/`, which does not exist on a clean checkout
 * before `pnpm build` — CI runs `pnpm test` first. Tests must resolve SDK source,
 * not build output, or they pass locally only because a stale `dist/` is lying around.
 */
export default defineConfig({
  resolve: {
    // order matters: longer subpaths first (D4 entry map)
    alias: [
      { find: "@scenio/scene-editor/element", replacement: pkg("element-entry.ts") },
      { find: "@scenio/scene-editor/three", replacement: pkg("three-entry.ts") },
      { find: "@scenio/scene-editor", replacement: pkg("index.ts") },
    ],
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
