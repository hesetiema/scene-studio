#!/usr/bin/env node
/**
 * Tarball consumption smoke (D9 消费测试 / D19 P3):
 * build → pack → install the tarball into a throwaway consumer → verify
 * exports (node ESM), types (tsc), and the element entry (vite build).
 * Run: node scripts/pack-smoke.mjs
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(root, "packages", "scene-editor");
const isWin = process.platform === "win32";

function run(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    shell: isWin,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
}

function step(msg) {
  console.log(`[pack-smoke] ${msg}`);
}

const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
const threeFloor = (pkg.peerDependencies?.three ?? "").replace(/^[\^~]/, "");
if (!threeFloor) throw new Error("peerDependencies.three missing");

/**
 * Document literal emitted into the consumer smoke — inlined so the smoke stays
 * dependency-free, but stamped with the package's own `SCHEMA_VERSION` so a
 * schema bump cannot leave a stale literal behind.
 */
const SMOKE_DOC = `{
  schemaVersion: SCHEMA_VERSION,
  sceneId: "t",
  revision: 0,
  objects: [],
  view: {
    camera: { position: [6, 5, 10], target: [0, 0, 0], fov: 60 },
    lights: {
      ambient: { color: "#ffffff", intensity: 0.55 },
      directional: { color: "#ffffff", intensity: 1, position: [5, 10, 7] },
    },
    environment: { background: null, gridVisible: true },
  },
}`;

step(`build ${pkg.name}@${pkg.version} (three floor ${threeFloor})`);
run("pnpm", ["--filter", pkg.name, "build"], root);

step("verify packed file list (exports and type declarations)");
const dryRun = JSON.parse(run("npm", ["pack", "--dry-run", "--json"], pkgDir));
const packedFiles = new Set((dryRun[0]?.files ?? []).map((f) => f.path));
const required = [
  "dist/index.js",
  "dist/index.d.ts",
  "dist/three-entry.js",
  "dist/three-entry.d.ts",
  "dist/element-entry.js",
  "dist/element-entry.d.ts",
  "package.json",
];
const missing = required.filter((f) => !packedFiles.has(f));
if (missing.length > 0) {
  throw new Error(`tarball missing files: ${missing.join(", ")}`);
}
step(`tarball file list OK (${packedFiles.size} files)`);

const tmp = mkdtempSync(join(tmpdir(), "scene-editor-pack-"));
try {
  step(`pack → ${tmp}`);
  const packOut = run("pnpm", ["pack", "--pack-destination", tmp], pkgDir).trim();
  const printed = packOut.split(/[\r\n]+/).pop().trim();
  const tarball = isAbsolute(printed) ? printed : join(tmp, printed);
  if (!existsSync(tarball)) throw new Error(`tarball not found: ${tarball} (pnpm pack said: ${printed})`);

const consumer = join(tmp, "consumer");
mkdirSync(consumer);
writeFileSync(
  join(consumer, "package.json"),
  `${JSON.stringify({ name: "pack-smoke-consumer", private: true, type: "module" }, null, 2)}\n`,
);

  const tsVersion = (pkg.devDependencies?.typescript ?? "5.9.3").replace(/^[\^~]/, "");
  const viteVersion = (pkg.devDependencies?.vite ?? "8.3.4").replace(/^[\^~]/, "");

  step("consumer: npm install tarball WITHOUT three (headless zero-three check)");
  run("npm", ["install", "--no-audit", "--no-fund", tarball], consumer);
  writeFileSync(
    join(consumer, "smoke-headless.mjs"),
    [
      `import assert from "node:assert/strict";`,
      `import { SCENE_EDITOR_VERSION, SCHEMA_VERSION, SceneDocumentSchema, parseSceneDocument, FakeRuntime, BatchTransformCommand } from "@scenio/scene-editor";`,
      `assert.equal(SCENE_EDITOR_VERSION, ${JSON.stringify(pkg.version)});`,
      `const doc = ${SMOKE_DOC};`,
      `assert.equal(parseSceneDocument({ ...doc, schemaVersion: 2 }).schemaVersion, SCHEMA_VERSION);`,
      `assert.equal(typeof FakeRuntime, "function");`,
      `assert.equal(typeof BatchTransformCommand, "function");`,
      `console.log("headless zero-three smoke OK");`,
      ``,
    ].join("\n"),
  );
  run("node", ["smoke-headless.mjs"], consumer);

  step("consumer: npm install three floor + toolchain");
  run(
    "npm",
    [
      "install",
      "--no-audit",
      "--no-fund",
      `three@${threeFloor}`,
      `@types/three@${threeFloor}`,
      `typescript@${tsVersion}`,
      `vite@${viteVersion}`,
    ],
    consumer,
  );

  step("consumer: node ESM smoke (core + three + SSR element entries, no DOM)");
  writeFileSync(
    join(consumer, "smoke-node.mjs"),
    [
      `import assert from "node:assert/strict";`,
      `import { SCENE_EDITOR_VERSION, SCHEMA_VERSION, SceneDocumentSchema, parseSceneDocument, FakeRuntime, AssetCache, createResolverAssetLoader, BatchTransformCommand, resolvedAssetUrl } from "@scenio/scene-editor";`,
      `import { ThreeRuntime, createRenderer } from "@scenio/scene-editor/three";`,
      `import { defineSceneEditor, SceneEditorElement } from "@scenio/scene-editor/element";`,
      `assert.equal(SCENE_EDITOR_VERSION, ${JSON.stringify(pkg.version)});`,
      `const doc = ${SMOKE_DOC};`,
      `assert.equal(typeof SceneDocumentSchema.parse(doc).sceneId, "string");`,
      `assert.equal(parseSceneDocument({ ...doc, schemaVersion: 2 }).schemaVersion, SCHEMA_VERSION);`,
      `assert.throws(() => SceneDocumentSchema.parse({ schemaVersion: 1 }));`,
      `assert.equal(typeof FakeRuntime, "function");`,
      `assert.equal(typeof AssetCache, "function");`,
      `assert.equal(typeof createResolverAssetLoader, "function");`,
      `assert.equal(typeof BatchTransformCommand, "function");`,
      `assert.equal(resolvedAssetUrl({ url: "https://example.test/a.glb" }), "https://example.test/a.glb");`,
      `assert.equal(typeof ThreeRuntime, "function");`,
      `assert.equal(typeof createRenderer, "function");`,
      `assert.equal(typeof SceneEditorElement, "function");`,
      `defineSceneEditor(); // SSR no-op without customElements`,
      `console.log("node smoke OK");`,
      ``,
    ].join("\n"),
  );
  run("node", ["smoke-node.mjs"], consumer);

  step("consumer: tsc --noEmit (types export conditions)");
  writeFileSync(
    join(consumer, "tsconfig.json"),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "bundler",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          types: [],
        },
        include: ["smoke.ts"],
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(consumer, "smoke.ts"),
    [
      `import { SCHEMA_VERSION, SceneDocumentSchema, type SceneDocument, type SceneRuntimePort, type CameraRuntimePort, type ResolvedAssetHandle, FakeRuntime } from "@scenio/scene-editor";`,
      `import { ThreeRuntime, type ThreeRuntimeOptions } from "@scenio/scene-editor/three";`,
      `import { defineSceneEditor, SceneEditorElement } from "@scenio/scene-editor/element";`,
      `const doc = SceneDocumentSchema.parse(${SMOKE_DOC}) satisfies SceneDocument;`,
      `const _opts: Partial<ThreeRuntimeOptions> = { enableControls: false };`,
      `const _rt: typeof ThreeRuntime = ThreeRuntime;`,
      `const _el: typeof SceneEditorElement = SceneEditorElement;`,
      `const _port: SceneRuntimePort & CameraRuntimePort = new FakeRuntime();`,
      `const _handle: ResolvedAssetHandle = { url: "blob:https://example.test/a", formatHint: "glb", release() {} };`,
      `void defineSceneEditor; void FakeRuntime; void doc; void _opts; void _rt; void _el; void _port; void _handle;`,
      ``,
    ].join("\n"),
  );
  run("npx", ["tsc", "--noEmit", "-p", "."], consumer);

  step("consumer: vite build (element entry through a bundler)");
  writeFileSync(
    join(consumer, "element-smoke.ts"),
    `import { defineSceneEditor } from "@scenio/scene-editor/element";\nconsole.log(typeof defineSceneEditor);\n`,
  );
  writeFileSync(
    join(consumer, "vite.config.js"),
    `export default ${JSON.stringify(
      {
        build: {
          lib: {
            entry: "element-smoke.ts",
            formats: ["es"],
            fileName: "element-smoke",
          },
          minify: false,
        },
        logLevel: "warn",
      },
      null,
      2,
    )};\n`,
  );
  run("npx", ["vite", "build"], consumer);
  const bundle = join(consumer, "dist", "element-smoke.js");
  if (!existsSync(bundle) || statSync(bundle).size === 0) {
    throw new Error("element bundle missing or empty");
  }

  step("consumer: vite build (zero-decoder ThreeRuntime + core must emit no Draco/Basis WASM)");
  writeFileSync(
    join(consumer, "three-only-smoke.ts"),
    [
      `import { createEmptyDocument } from "@scenio/scene-editor";`,
      `import { ThreeRuntime } from "@scenio/scene-editor/three";`,
      `console.log(typeof createEmptyDocument, typeof ThreeRuntime);`,
      ``,
    ].join("\n"),
  );
  writeFileSync(
    join(consumer, "vite.three-only.config.js"),
    `export default ${JSON.stringify(
      {
        build: {
          outDir: "dist-three-only",
          lib: {
            entry: "three-only-smoke.ts",
            formats: ["es"],
            fileName: "three-only-smoke",
          },
          minify: false,
        },
        logLevel: "warn",
      },
      null,
      2,
    )};\n`,
  );
  run("npx", ["vite", "build", "--config", "vite.three-only.config.js"], consumer);
  const threeOnlyDir = join(consumer, "dist-three-only");
  const leakedDecoders = [];
  const scanDir = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) scanDir(full);
      else if (/\.wasm$|draco_decoder|basis_transcoder/i.test(entry.name)) {
        leakedDecoders.push(entry.name);
      }
    }
  };
  scanDir(threeOnlyDir);
  if (leakedDecoders.length > 0) {
    throw new Error(`zero-decoder build leaked decoder assets: ${leakedDecoders.join(", ")}`);
  }

  step(`PASS — ${pkg.name}@${pkg.version} consumable (exports/types/element/SSR-import/zero-decoder)`);
  rmSync(tmp, { recursive: true, force: true });
} catch (err) {
  console.error(`[pack-smoke] FAIL — kept workdir for debugging: ${tmp}`);
  throw err;
}
