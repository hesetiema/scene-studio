# scene-studio

Embeddable 3D scene editor and model viewer for the web. Published as
[`@scenio/scene-editor`](https://www.npmjs.com/package/@scenio/scene-editor).
This repo tracks `0.9.0`. Run `npm view @scenio/scene-editor dist-tags` to see what is live.

**[Live demo →](https://hesetiema.github.io/scene-studio/)** · [Examples](https://hesetiema.github.io/scene-studio/examples.html) · [![Pages](https://github.com/hesetiema/scene-studio/actions/workflows/pages.yml/badge.svg)](https://github.com/hesetiema/scene-studio/actions/workflows/pages.yml) — the studio with a sample model loaded, a [programmatic examples page](https://hesetiema.github.io/scene-studio/examples.html) (eight primitives, a cloned subtree, a custom node driven by `onFrame` — no data dependency, works on a fresh clone), plus the [vent demo](https://hesetiema.github.io/scene-studio/vent-demo.html) on a sanitized snapshot. Everything else in `apps/playground` is a local test host.

**Docs:** English (this page) · [简体中文](README.zh-CN.md) · [Architecture & benchmarks](docs/ARCHITECTURE.md) · [Package quick start](packages/scene-editor/README.md) · [API reference](packages/scene-editor/API.md)

## Why `@scenio/scene-editor`

| Option | Best for | Trade-off vs `@scenio/scene-editor` |
|---|---|---|
| **`<model-viewer>`** | Standalone single-model showcase | Viewer-only: no scene document, no hierarchy, no gizmo/undo/redo, no host save/conflict contract |
| **React Three Fiber / TresJS** | Creative 3D sites & custom shaders | Framework-coupled; you build document schema, undo merging, multi-select gizmos, export, and conflict handling from scratch |
| **Three.js Editor / PlayCanvas** | Standalone authoring apps | Heavy full-app UI coupled to its own chrome; not designed as a zero-CSS embeddable Web Component + headless Node SDK |
| **`@scenio/scene-editor`** | **Embeddable 3D viewing + lightweight editing in web apps** | One Zod-validated document model for viewer, editor, headless Node, and AI agents; zero CSS, zero host I/O |

### Where it fits (system boundary & non-goals)

```text
Host App (Auth / API / Storage / OPFS / Your UI Panels & CSS)
   │  loadDocument() · save-request / markSaved() · assetResolver
   ▼
@scenio/scene-editor  (Document Schema v6 · Undo/Redo · Selection · Gizmos · AI Tools)
   │  RuntimeContract (optional WebGL2 / WebGPU)
   ▼
three (optional peer) + three-mesh-bvh (optional peer, >2k tri BVH picking)
```

**Explicit non-goals**: no built-in CSS or UI panels (sizing & chrome belong to the host), no host network I/O or CRDT (optimistic `revision` + structured conflict), no AR/XR, no domain-specific BIM/CAD loaders in the SDK.

## What this is

One document model, one runtime contract, two shapes:

| Shape | Entry | Use when |
|---|---|---|
| **Viewer** | `<scene-editor src="model.glb">` | You only need the model on screen, orbitable, model-viewer style |
| **Editor** | `<scene-editor>` + `loadDocument(doc)` | The scene is editable: select, gizmo, add/remove, undo/redo, host save |

A preview is not a second code path: the element synthesizes a one-object document and drives
the same load/select/history pipeline, so a viewer can be upgraded to an editor without a rewrite.
The two shapes are **visually distinct by construction**: a `src` preview is `mode="viewer"` and
owns no authoring chrome — no transform gizmo, no click-to-select, no editor keystrokes — while a
host document is `mode="editor"`. The effective value is mirrored to `data-mode` for CSS. A headless
facade (`createSceneEditor({ runtime })`) is also available for hosts bringing their own UI.

Install with `npm install @scenio/scene-editor three` (`three@^0.186.0` is a peer dependency), then
register the element once in your app entry with
`import { defineSceneEditor } from "@scenio/scene-editor/element"; defineSceneEditor();`.
After that, viewer pages need no JavaScript at all. The package ships no CSS: the element is an
unstyled custom element, so the host gives it a block box and a size (the inline `style` below, or
`scene-editor { display: block; height: 480px }`).

## Example 1 — Viewer: attributes only, no JavaScript

```html
<scene-editor
  src="/models/robot.glb"
  style="display: block; width: 100%; height: 480px"
  auto-rotate
  camera-orbit="0deg 75deg 2m"
  environment-image="neutral"
  tone-mapping="neutral"
  shadow-intensity="0.8"
  reveal="interaction"
  alt="Robot"
>
  <img slot="poster" src="/poster.jpg" alt="" />
  <div slot="error">Could not load the model</div>
</scene-editor>
```

`src` is read once when the element connects: declare it in the markup (or set it before connection);
changing it later has no effect — replace the element, or use `loadDocument()` when the host owns the
document. Every other viewer-side switch is a live attribute and none of them writes to the document.
`load` fires after the camera is framed, and a failure shows `slot="error"` (or a built-in message)
instead of an empty canvas. Compressed glTF (Draco / KTX2 / Meshopt) needs one more attribute — `decoder-path="/decoders/"`
for a self-hosted payload directory or `decoder-cdn` for the pinned CDN; without it a Draco model still
fails, but names the missing decoder instead of showing a blank canvas. The full attribute list,
hotspots, `display-mode` / `explode` overlays and playback transport are in the
[package quick start](packages/scene-editor/README.md).

## Example 2 — Editor: a real host integration

The host owns the document, the backend and the buttons. The SDK never talks to your API: it emits
`save-request` and waits for `markSaved(revision)`.

```html
<scene-editor id="editor" style="display: block; width: 100%; height: 600px"></scene-editor>
<button id="save" disabled>Save</button>

<script type="module">
  import { defineSceneEditor } from "@scenio/scene-editor/element";
  defineSceneEditor();

  const el = document.querySelector("#editor");
  const saveBtn = document.querySelector("#save");

  await el.ready;
  await el.loadDocument(await (await fetch("/api/scenes/42")).json());

  el.addEventListener("save-request", async ({ detail }) => {
    const res = await fetch(`/api/scenes/${detail.document.sceneId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(detail.document),
    });
    if (res.ok) el.markSaved((await res.json()).revision);
  });
  el.addEventListener("history-change", ({ detail }) => {
    saveBtn.disabled = !detail.dirty;
  });
  el.addEventListener("error", ({ detail }) => console.error(detail.code, detail.message));
  saveBtn.addEventListener("click", () => el.requestSave());
</script>
```

Editing is document-driven (`loadDocument` with a schema-v6 JSON; v1–v5 migrate automatically), headless-first, and host-owned
for persistence: on a revision mismatch your server rejects, you surface a structured conflict and
the user decides — the SDK never auto-merges. The full host contract (undo/redo buttons, events,
document model, assets, upload/export, plugins, errors) lives in
[`packages/scene-editor/README.md`](packages/scene-editor/README.md); every symbol is in
[`API.md`](packages/scene-editor/API.md).

## Layout

- `packages/scene-editor/` — the npm package (headless core + element + three adapter)
- `apps/playground/` — reference host, perf bench, visual fixtures
- `e2e/` — Playwright specs (critical, studio, visual, perf)
- `docs/` — architecture, highlights, measured benchmarks
- `scripts/` — release-metadata guard and npm pack smoke test

`three` is a peer dependency and only imported statically under `packages/scene-editor/src/three/`
and `packages/scene-editor/src/assets/`; the core and runtime layers never touch a renderer.

## Develop

Requires Node 24+ and pnpm 11+. From the repo root: `pnpm install`, then `pnpm typecheck` (tsc
across packages), `pnpm test` (vitest unit tests) and `pnpm build` (vite build + `.d.ts` for every
package).

| Gate | Command | Covers |
|---|---|---|
| Unit | `pnpm test` | vitest suites; CI runs a `three` version matrix (`0.186.0` + `latest`) |
| Boundaries | `pnpm test:boundaries` | SDK `B1`–`B4` + playground `P1`–`P4` import rules; catches type-only cycles `tsc` misses |
| E2E | `pnpm test:e2e` | critical viewer/editor flows + decoder regression |
| Visual | `pnpm test:e2e:visual` | canvas-only baselines, SwiftShader, 1% tolerance |
| Perf | `pnpm test:perf` | first-interactive, p95 frame time, unload-zero |
| Release | `pnpm test:release` | package/README/LICENSE/repository consistency |
| Packaging | `pnpm test:pack` | `npm pack` → fresh consumer install/typecheck/build |

A red `latest` leg on a new `three` minor is the intended early warning for the peer range.
Playground: `pnpm --filter @scenio/playground dev` → <http://127.0.0.1:3000>
(see [apps/playground/README.md](apps/playground/README.md)). A loaded model opens in
**viewer** mode there; the header's 编辑 switch reveals the authoring chrome
(`?mode=editor` boots straight into it). Host-shaped API regression lives in the SDK unit tests;
the browser e2e suites target the studio, the minimal host page, the examples page and the perf bench
(`examples.html` needs no local data, so it is the page a fresh clone can actually render).

## Status and roadmap

`0.9.0` alpha is tracked in this repo;
run `npm view @scenio/scene-editor dist-tags` for what is live on npm. The API may still shift before
`1.0.0`; after that, semver applies.

- **`0.9.0`** — multi-object `applyBatchTransform()` (`BatchTransformCommand`
  with sliding merge window), gizmo `local`/`world` space (`transform-space` / `setTransformSpace`),
  snap increments (`setTransformSnap`) and multi-select centroid pivot; static non-variant glTF
  instancing; full export locking (`el.exporting` / `data-exporting`) that freezes controls,
  animations and edits while exporting; `BoxHelper` selection highlight; CI E2E coverage for
  `examples`, `viewer-mode` and `decoders`; and a round of P0 reliability fixes and P1 performance
  optimizations.

- **`0.8.0`** — three extension seams and two editing gaps closed. `onFrame(cb)` runs callbacks between
  the mixer and the draw, on the same rAF as playback (no subscribers, no loop) — the "animate without
  a clip" answer. `rendererFactory` may return a Promise (WebGPU), so `ThreeRuntime.create()` is the
  async constructor, and a `capability-degraded` event reports skipped IBL / contact shadow / WebGL2
  fallback instead of failing silently. Schema v6 adds `type: "custom"` nodes whose content comes from
  a host factory registered with `registerObjectFactory()`. `cloneObject()` copies a whole subtree as
  one undo step. `examples.html` shows all of it with zero external assets.
- **`0.7.1`** — tag-driven releases now publish through npm trusted publishing (OIDC): no token,
  no human OTP, provenance attestation attached automatically. SDK fixes: repaint after a
  material-variant switch, `dirty` compared against the last clean view; BIM loading moved out of
  the package into the playground app; internal rig/element refactors. The three public entries
  are unchanged.
- **`0.7.0`** — schema v3: real `parentId` hierarchy, `type: "primitive"` (8 procedural kinds),
  per-object `material` overrides, `view.lights.additional`; undoable `addObject` / `removeObject` /
  `reparent` / `setMaterial`, validated by the same `validateHierarchy` used on load.
- **`0.6.0`** — one-line glTF preview (`src`), auto-framing, `progress`/`load` lifecycle,
  tone mapping / exposure, `visibility-change` and opt-in `view-changing`.
- **`0.7.0`, viewer surface** (element attributes + optional runtime methods, `view` schema
  untouched): `camera-orbit` / `field-of-view` with easing, `environment-image` presets and HDR URLs,
  contact shadows, embedded glTF cameras, morph targets, playback transport with `play` / `pause` /
  `loop` / `finished`, hotspots with normals, pointer sensitivities, `loaded` / `modelIsVisible`.
- **`0.7.0`, viewer performance** — refcounted placeholder resources (5 000 objects: 11 MB of heap
  instead of 26 MB), per-asset static merge (200 same-material meshes → 1), BVH-accelerated picking
  above 2 000 triangles (12.0 ms → 0.10 ms, loaded on demand in its own chunk), and multi-clip
  blending on a single mixer.
- **`0.7.0`, integration ergonomics** — the host-side "upload → edit → export" boilerplate moved
  into the SDK: `createSceneDocument` / `createDocumentFromAsset`, `createFileBundleUrl` +
  `el.loadFiles()` (with `assetFormatHint` so `blob:` URLs parse correctly), `el.exportDocument()`
  exporting document transforms rather than preview state, `downloadBlob()` and `el.toBlob()`.
  Viewport overlays are pure attributes now: `display-mode` (shading — batching-aware) and
  `explode` (component explode, document-preserving), plus `LIGHTING_PRESETS` as exportable data.

Next: see [TODOS.md](TODOS.md) for the prioritised viewer gaps, editing gaps and explicit non-goals
(no CRDT collaboration, no plugin panel slots, no per-product package split).

## Documentation

| Document | Language | Covers |
|---|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 简体中文 | Layers, design decisions, highlights, measured benchmarks |
| [docs/RECIPES.md](docs/RECIPES.md) | 简体中文 | Business plugins (clipping/measure/annotations), `EffectComposer`, AI Agent/MCP tools, React/Vue wrappers |
| [CHANGELOG.md](CHANGELOG.md) | English | Version-by-version release notes |
| [README.md](README.md) / [README.zh-CN.md](README.zh-CN.md) | EN / 中文 | Project overview, development, gates, release |
| [packages/scene-editor/README.md](packages/scene-editor/README.md) | English | Install, viewer + editor usage, document model, assets, plugins |
| [packages/scene-editor/README.zh-CN.md](packages/scene-editor/README.zh-CN.md) | 简体中文 | Quick start and core concepts |
| [packages/scene-editor/API.md](packages/scene-editor/API.md) | English | Full API reference |
| [apps/playground/README.md](apps/playground/README.md) | English | Reference host and module map |
| [e2e/visual/README.md](e2e/visual/README.md) | 简体中文 | Visual regression workflow |
| [TODOS.md](TODOS.md) | 简体中文 | Prioritised gaps and explicit non-goals |

## License

MIT — see [LICENSE](LICENSE).
