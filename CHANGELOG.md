# Changelog

All notable changes to `@scenio/scene-editor` are documented here.
The API may still evolve before `1.0.0`; starting at `1.0.0`, semver applies.

## [0.9.0] - 2026-12

### Added
- **Multi-object batch transforms & gizmo controls**: `BatchTransformCommand` (500ms sliding merge window), `applyBatchTransform()`, `batch-transform-commit` runtime event, `TransformSpace` (`world` | `local`, attribute `transform-space`), `TransformSnap` (`setTransformSnap`), and multi-select centroid pivot.
- **Element DX & TypeScript surface**:
  - Global `HTMLElementTagNameMap` augmentation for `"scene-editor"`.
  - Fixed `addEventListener` / `removeEventListener` overloads (preserves `HTMLElementEventMap`).
  - Element methods/getters: `setTransformMode`, `canUndo`, `canRedo`, `duration`, `smoothViewTo`, `runtimeFactory` (per-instance), and `undo()`/`redo()` returning `boolean`.
  - Re-exported `SceneEditorMode`, `RuntimeFactoryOptions`, and `SceneEditorRuntimeFactory` from `@scenio/scene-editor/element`.
  - `src-format` attribute and automatic `glb` fallback for extensionless/`blob:` `src` URLs.
  - Lazy `.obj` / `.stl` support in `createResolverAssetLoader` (preserving `ResolvedAssetHandle.release()`, `AbortSignal`, `onProgress`, and `withCredentials`).
- **Architecture & reliability (Phase 0–3)**:
  - `RuntimeContract` composed from 6 orthogonal capability ports (`Scene`, `Camera`, `Interaction`, `Presentation`, `Animation`, `Export`).
  - `ResolvedAssetHandle` (`url`, `formatHint?`, idempotent `release?()`) + `AbortSignal` forwarding in `AssetResolver`.
  - `LatestTaskGuard` async race guard, `webglcontextlost`/`webglcontextrestored` self-recovery in `ThreeRuntime`, `SessionGate` (`sessionPhase`) + `keyboard-shortcuts="auto|none"`, and unified `FrameLoop` + `RenderDirty` coalescing.
  - Full export locking (`el.exporting` / `data-exporting="true"`), static non-variant glTF instancing, and `BoxHelper` selection highlight.
- **AI & IDE package metadata**: shipped `llms.txt` and `custom-elements.json` in the npm tarball.
- **Business 3D plugins & post-processing hook (`./three`)**: added `createClippingPlugin`, `createMeasurePlugin`, `createAnnotationPlugin`, and `ThreeRuntime.setCustomRender()` / `RenderLoop.setCustomRender()` for `EffectComposer` integration.
- **AI / Agent native 3D scene protocol (`.` & `./element`)**: added `SCENE_TOOL_DEFINITIONS` (12 JSON-Schema tools), `createSceneToolExecutor(editor)`, and `el.createToolExecutor()`.
- **Unified asset loader**: converged optional `normalize`, `targetSize`, and `inspectMetadata` into `createResolverAssetLoader` (marking `createUniversalAssetLoader` `@deprecated`).
- **Cookbook**: added `docs/RECIPES.md` covering business plugins, `EffectComposer`, MCP/AI tool wiring, and React/Vue/Next.js wrappers.
- **Vertical 3D host ergonomics (Z-up, overlays, controlled mode, gizmo & context events)**:
  - Coalesced redraw `invalidate()` on `RuntimeContract` / `ThreeRuntime` / `FakeRuntime` / `<scene-editor>` (distinct from synchronous `render()`).
  - In-place `custom` object updates via `CustomObjectHandle.update?(params, dto)` and `updateObjectParams(id, params)`.
  - First-class Z-up support (`upAxis?: "y" | "z"` on `ThreeRuntimeOptions` and `<scene-editor up-axis>`) driving `camera.up`, floor `GridHelper` orientation, turntable yaw axis, and framing.
  - Managed read-only `overlayRoot` + `registerOverlay(object)` + `invalidateBounds()` + `autoClipPlanes?: boolean` / `setAutoClipPlanes()` (excluded from document/picking/gizmo/export, included in `near/far` clip-plane bounds).
  - Gizmo axis constraints `setTransformAxes({ x?, y?, z? })` / `transformAxes`, `isGizmoDragging`, and `gizmo-drag-start` / `gizmo-drag-end` events.
  - `context-lost` / `context-restored` events on `RuntimeEventBus`, `SceneEditor`, and `<scene-editor>`.
  - Controlled-mode sync `syncObjectTransform(id, transform)` and `<scene-editor history="internal|external">` (dispatches `transform-commit` / `batch-transform-commit` without mutating internal undo history or intercepting host `Ctrl/Cmd+Z/Y`).

### Fixed
- **True SSR safety**: `@scenio/scene-editor/element` no longer throws `ReferenceError: HTMLElement is not defined` during SSR evaluation, and `defineSceneEditor()` guards `typeof customElements === "undefined"`.
- **Headless zero-`three` core**: `@scenio/scene-editor` (`.`) no longer statically imports `three` at module scope (enforced by boundary rule `B4` and `pack-smoke.mjs`).
- **Bundle hygiene**: externalized `three-mesh-bvh` in Vite build (removing 127 KB duplicate chunk), isolated `lazy-decoders` and `universal-asset-loader` into dedicated chunks so zero-decoder consumers emit no Draco/Basis WASM assets (enforced in `pack-smoke.mjs`), removed duplicate `zod` devDependency, added `"sideEffects": false`, `sourcemap`, and `declarationMap`.
- **Type narrowing**: narrowed `OrbitControlsLike` / `TransformControlsLike` event names to match `three@0.186` controls without casts, and aligned `SceneObjectDTO` transform tuples to readonly `Transform`.
- **Frame-loop re-entrancy**: `invalidate()` / `start()` / `stop()` called from inside a frame (`step`, `onFrame` subscribers, `draw`, `afterDraw`) now coalesce into the in-flight frame or book exactly one follow-up rAF — no double-scheduled frames, no recursive draws, and `stop()` mid-frame parks after the current frame.
- **React StrictMode double-mount**: preserved host-registered plugins across `disconnect → reconnect`, guarded stale async `loadDocument`/`#loadPreview` completions, and cleaned up `runtime.events` subscriptions on disconnect.
- **Performance**: eliminated per-frame $O(N)$ layout thrashing in hotspot updates (two-pass projection + cached canvas size) and reduced large-scene load progress aggregation from $O(N^2)$ to $O(1)$.

## [0.8.0] - 2026-11-27

### Added
- Per-frame hook `onFrame(cb)` running between animation mixers and draw on the shared on-demand `FrameLoop`.
- Async renderer construction via `ThreeRuntime.create({ rendererFactory })` (WebGPU opt-in) with explicit `capability-degraded` events.
- Schema v6 `type: "custom"` nodes with `registerObjectFactory()`.
- Subtree deep copy `cloneObject(id, { offset })` as a single undo step.
- Self-contained programmatic `examples.html` page.

## [0.7.1] - 2026-11

### Changed & Fixed
- Tag-driven npm OIDC trusted publishing with provenance attestation.
- Repaint immediately after `setVariant()`; compare `dirty` against the last clean view.
- Moved domain-specific BIM/FBX loading out of the SDK into `apps/playground/src/vent/bim/`.

## [0.7.0] - 2026-11

### Added
- Viewer/editor separation (`mode="viewer|editor"`, `data-mode`), schema v3 (`parentId`, 8 `primitive` kinds, per-object `material` overrides, `view.lights.additional`), undoable `addObject`/`removeObject`/`reparent`/`setMaterial`.
- Full `<model-viewer>`-aligned viewer surface: `camera-orbit`, `field-of-view`, `environment-image`, contact shadows, embedded glTF cameras, morph targets, animation blending, hotspots, `display-mode`, `explode`, `decoder-path`/`decoder-cdn`.
- Performance suite: spatial chunked `InstancedMesh` batching, refcounted placeholder pool, static same-material mesh merge, on-demand `three-mesh-bvh` picking.
- Integration helpers: `createSceneDocument`, `createDocumentFromAsset`, `createFileBundleUrl`, `el.loadFiles()`, `el.exportDocument()`, `downloadBlob()`, `el.toBlob()`, `LIGHTING_PRESETS`.

## [0.6.0] - 2026-11

### Added
- Declarative `<scene-editor src="model.glb">` preview, auto-framing, `progress`/`load`/`error` lifecycle, tone mapping / exposure, `visibility-change`, and opt-in `view-changing`.
