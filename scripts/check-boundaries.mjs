#!/usr/bin/env node
// Import-boundary gate for packages/scene-editor/src (SDK) and apps/playground/src (host).
//
// SDK rules (AGENTS.md Invariants 1-3):
//   B1  only three/ and assets/ may *statically* import three.
//       element/ may reference three only through a lazy `import()` or a
//       type-position `import()` — never a static `import ... from`.
//   B2  core/ must not import element/ or three/
//   B3  no import cycles anywhere in packages/scene-editor/src/
//
// Playground host rules (docs/TOP_LEVEL_ARCHITECTURE.md A10):
//   P1  studio/ui/panels/ and studio/viewer/viewer-state.ts must not statically import three
//   P2  vent/graph/ must not import three or vent/bim/ (renderer- and BIM-agnostic 2D layer)
//   P3  apps/playground/src/ must not reach into packages/ via relative paths
//       (must import through @scenio/scene-editor{,/element,/three})
//   P4  no import cycles anywhere in apps/playground/src/
//
// Exit 0 = clean, 1 = violations. No dependencies, no build step.
//
// Usage:  node scripts/check-boundaries.mjs [--profile sdk|playground|all] [--root <dir>] [--quiet]
//   --profile  which rule set to run (default: "all", or "sdk" when --root is supplied)
//   --root     override the source root for a single profile run

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..");
const DEFAULT_SDK_ROOT = path.resolve(REPO_ROOT, "packages/scene-editor/src");
const DEFAULT_PLAYGROUND_ROOT = path.resolve(REPO_ROOT, "apps/playground/src");

const args = process.argv.slice(2);
const quiet = args.includes("--quiet");
const rootFlag = args.indexOf("--root");
const customRoot = rootFlag >= 0 && args[rootFlag + 1] ? path.resolve(args[rootFlag + 1]) : null;
const profileFlag = args.indexOf("--profile");
const requestedProfile =
  profileFlag >= 0 && args[profileFlag + 1]
    ? args[profileFlag + 1]
    : customRoot
      ? "sdk"
      : "all";

if (!["sdk", "playground", "all"].includes(requestedProfile)) {
  console.error(`check-boundaries: unknown --profile "${requestedProfile}" (expected sdk|playground|all)`);
  process.exit(1);
}

// Layers allowed a STATIC three import in the SDK. element/ is intentionally absent:
// it must stay lazy so the element entry does not pull three at module scope.
const THREE_STATIC_ALLOWED = new Set(["three", "assets"]);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".ts") && !e.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

// Blank out comments while preserving every newline, so match indices still map
// to the original line numbers. A line-based scan would miss multi-line imports
// (`import type {\n  A,\n} from "x"`), which are the majority in this codebase.
function maskComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

/**
 * Classify every module specifier in a file.
 * @returns {{spec:string, line:number, kind:"static"|"type"|"lazy"|"side-effect"}[]}
 */
function importsOf(file) {
  const src = maskComments(fs.readFileSync(file, "utf8"));
  const lineAt = (idx) => src.slice(0, idx).split("\n").length;
  const out = [];

  // import type X from "spec" | import { type X } from "spec" | export * from "spec"
  // The clause may not contain ";" so a match cannot run past its own statement.
  for (const m of src.matchAll(
    /(?:^|\n)[ \t]*(?:import|export)[ \t]+(type[ \t]+)?([^;]*?)\bfrom[ \t]*["']([^"']+)["']/g,
  )) {
    const [, typeKw, clause, spec] = m;
    const trimmed = (clause ?? "").trim();
    const onlyInlineTypes =
      trimmed.startsWith("{") &&
      trimmed.endsWith("}") &&
      trimmed
        .slice(1, -1)
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .every((part) => /^type\s+/.test(part));
    out.push({ spec, line: lineAt(m.index), kind: typeKw || onlyInlineTypes ? "type" : "static" });
  }

  // import "spec"  (side effect)
  for (const m of src.matchAll(/(?:^|\n)[ \t]*(?:import|export)[ \t]*["']([^"']+)["']/g)) {
    out.push({ spec: m[1], line: lineAt(m.index), kind: "side-effect" });
  }

  // import("spec") / import("spec").Foo — dynamic OR type-position; both stay out of the static graph
  for (const m of src.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
    out.push({ spec: m[1], line: lineAt(m.index), kind: "lazy" });
  }

  return out;
}

const isThree = (spec) => spec === "three" || spec.startsWith("three/");

function resolveLocal(fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  const t = path.resolve(path.dirname(fromFile), spec);
  for (const cand of [t, `${t}.ts`, path.join(t, "index.ts")]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  return null;
}

function detectCycles(files, graph, rel, ruleCode) {
  const WHITE = 0;
  const GREY = 1;
  const BLACK = 2;
  const color = new Map();
  const reported = new Set();
  const cycles = [];

  function dfs(node, stack) {
    color.set(node, GREY);
    stack.push(node);
    for (const dep of graph.get(node) ?? []) {
      if (!graph.has(dep)) continue;
      const c = color.get(dep) ?? WHITE;
      if (c === GREY) {
        const at = stack.indexOf(dep);
        const cycle = [...stack.slice(at), dep];
        const key = [...cycle].sort().join("|");
        if (!reported.has(key)) {
          reported.add(key);
          cycles.push({ rule: ruleCode, where: cycle.map(rel).join(" -> "), detail: "import cycle" });
        }
      } else if (c === WHITE) {
        dfs(dep, stack);
      }
    }
    color.set(node, BLACK);
    stack.pop();
  }

  for (const f of files) if ((color.get(f) ?? WHITE) === WHITE) dfs(f, []);
  return cycles;
}

function checkSdk(rootDir) {
  const rel = (p) => path.relative(rootDir, p).replace(/\\/g, "/");
  const layerOf = (p) => rel(p).split("/")[0];

  if (!fs.existsSync(rootDir)) {
    console.error(`check-boundaries: SDK source root not found: ${rootDir}`);
    process.exit(1);
  }

  const files = walk(rootDir);
  const violations = [];
  const lazyThree = [];
  const graph = new Map();

  for (const file of files) {
    const layer = layerOf(file);
    const deps = [];
    for (const { spec, line, kind } of importsOf(file)) {
      if (isThree(spec)) {
        if (kind === "lazy") {
          lazyThree.push(`${rel(file)}:${line}  ->  ${spec}`);
        } else if (kind !== "type" && !THREE_STATIC_ALLOWED.has(layer)) {
          violations.push({
            rule: "B1",
            where: `${rel(file)}:${line}`,
            detail: `layer "${layer}/" has a ${kind} import of "${spec}". Only three/ and assets/ may import three statically; element/ must stay lazy (import()).`,
          });
        }
      }

      const dep = resolveLocal(file, spec);
      if (!dep) continue;
      deps.push(dep);
      if (layer === "core" && (layerOf(dep) === "three" || layerOf(dep) === "element")) {
        violations.push({
          rule: "B2",
          where: `${rel(file)}:${line}`,
          detail: `core/ imports "${rel(dep)}" — core is the leaf layer and must not depend on the adapter or DOM layer.`,
        });
      }
    }
    graph.set(file, deps);
  }

  violations.push(...detectCycles(files, graph, rel, "B3"));

  // B4: headless entry (`src/index.ts`) must not statically reach `three`
  // transitively (ignoring type-only and lazy dynamic imports).
  const runtimeGraph = new Map();
  const staticThreeFiles = new Set();
  for (const file of files) {
    const runtimeDeps = [];
    for (const { spec, kind } of importsOf(file)) {
      if (kind === "type" || kind === "lazy") continue;
      if (isThree(spec)) staticThreeFiles.add(file);
      const dep = resolveLocal(file, spec);
      if (dep) runtimeDeps.push(dep);
    }
    runtimeGraph.set(file, runtimeDeps);
  }
  const indexEntry = path.join(rootDir, "index.ts");
  if (runtimeGraph.has(indexEntry)) {
    const seen = new Set([indexEntry]);
    const queue = [[indexEntry, [rel(indexEntry)]]];
    while (queue.length > 0) {
      const [curr, chain] = queue.shift();
      if (staticThreeFiles.has(curr)) {
        violations.push({
          rule: "B4",
          where: rel(curr),
          detail: `headless entry "index.ts" statically reaches "three" via ${chain.join(" -> ")}. Keep index.ts three-free at module scope.`,
        });
        break;
      }
      for (const next of runtimeGraph.get(curr) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push([next, [...chain, rel(next)]]);
        }
      }
    }
  }

  const edges = [...graph.values()].reduce((a, b) => a + b.length, 0);
  return { name: "sdk", files: files.length, edges, violations, lazyThree };
}

function checkPlayground(rootDir) {
  const rel = (p) => path.relative(rootDir, p).replace(/\\/g, "/");
  const packagesDir = path.resolve(REPO_ROOT, "packages");

  if (!fs.existsSync(rootDir)) {
    console.error(`check-boundaries: playground source root not found: ${rootDir}`);
    process.exit(1);
  }

  const files = walk(rootDir);
  const violations = [];
  const graph = new Map();

  for (const file of files) {
    const fileRel = rel(file);
    const isPanelOrState =
      fileRel.startsWith("studio/ui/panels/") || fileRel === "studio/viewer/viewer-state.ts";
    const isVentGraph = fileRel.startsWith("vent/graph/");
    const deps = [];

    for (const { spec, line, kind } of importsOf(file)) {
      if (isThree(spec)) {
        if (isPanelOrState && kind !== "type") {
          violations.push({
            rule: "P1",
            where: `${fileRel}:${line}`,
            detail: `"${fileRel}" has a ${kind} import of "${spec}" — studio UI panels and viewer-state must stay decoupled from three.`,
          });
        }
        if (isVentGraph) {
          violations.push({
            rule: "P2",
            where: `${fileRel}:${line}`,
            detail: `vent/graph/ imports "${spec}" — the 2D graph layer must stay renderer-agnostic (zero three imports).`,
          });
        }
      }

      if (spec.startsWith(".")) {
        const targetAbs = path.resolve(path.dirname(file), spec);
        const insidePackages =
          targetAbs === packagesDir || targetAbs.startsWith(`${packagesDir}${path.sep}`);
        if (insidePackages) {
          violations.push({
            rule: "P3",
            where: `${fileRel}:${line}`,
            detail: `playground imports "${spec}" directly from packages/ — always consume the SDK through "@scenio/scene-editor{,/element,/three}".`,
          });
        }
      }

      const dep = resolveLocal(file, spec);
      if (!dep) continue;
      const depRel = rel(dep);
      if (!depRel.startsWith("..")) deps.push(dep);

      if (isVentGraph && depRel.startsWith("vent/bim/")) {
        violations.push({
          rule: "P2",
          where: `${fileRel}:${line}`,
          detail: `vent/graph/ imports "${depRel}" — the 2D graph layer must not depend on vent/bim/.`,
        });
      }
    }
    graph.set(file, deps);
  }

  violations.push(...detectCycles(files, graph, rel, "P4"));
  const edges = [...graph.values()].reduce((a, b) => a + b.length, 0);
  return { name: "playground", files: files.length, edges, violations, lazyThree: [] };
}

const reports = [];
if (requestedProfile === "sdk" || requestedProfile === "all") {
  reports.push(checkSdk(customRoot ?? DEFAULT_SDK_ROOT));
}
if (requestedProfile === "playground" || requestedProfile === "all") {
  reports.push(checkPlayground(customRoot ?? DEFAULT_PLAYGROUND_ROOT));
}

const totalViolations = reports.reduce((sum, r) => sum + r.violations.length, 0);

if (totalViolations > 0) {
  for (const r of reports) {
    if (r.violations.length === 0) continue;
    console.error(
      `check-boundaries [${r.name}]: ${r.violations.length} violation(s) across ${r.files} files\n`,
    );
    for (const v of r.violations) {
      console.error(`  [${v.rule}] ${v.where}`);
      console.error(`        ${v.detail}\n`);
    }
  }
  console.error(
    "Fix the dependency, not the check. Rationale: AGENTS.md (Invariants 1-3) & docs/TOP_LEVEL_ARCHITECTURE.md (A10).",
  );
  process.exit(1);
}

if (!quiet) {
  for (const r of reports) {
    console.log(
      `check-boundaries [${r.name}]: OK — ${r.files} files, ${r.edges} internal edges, 0 cycles, 0 violations.`,
    );
    if (r.lazyThree.length > 0) {
      console.log(`\nSanctioned lazy three edges (not in the static graph): ${r.lazyThree.length}`);
      for (const l of r.lazyThree) console.log(`  ${l}`);
    }
  }
}
process.exit(0);
