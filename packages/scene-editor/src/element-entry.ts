/**
 * `@scenio/scene-editor/element` — the `<scene-editor>` custom element.
 * ships no CSS: size and position the element from the host. Safe to import
 * during SSR (no `HTMLElement` / `customElements` at module scope); call
 * `defineSceneEditor()` in the browser before using the `<scene-editor>` tag.
 */
export { defineSceneEditor } from "./element/register";
export {
  SceneEditorElement,
  CAPTURED_COMBOS,
  type CameraOrbit,
  type GateCapability,
  type HistoryMode,
  type HotspotConfig,
  type HotspotData,
  type HotspotVector,
  type KeyboardShortcutsMode,
  type RuntimeFactoryOptions,
  type SceneEditorMode,
  type SceneEditorRuntimeFactory,
  type SceneExportOptions,
  type SessionPhase,
  type VisibilityObserver,
  type VisibilityObserverFactory,
} from "./element/scene-editor-element";
export type { SceneEditorElementEventMap } from "./runtime/create-scene-editor";
export type { TransformAxes, TransformSnap, TransformSpace, UpAxis } from "./runtime/runtime-contract";
export { createSrcDocument, SRC_ASSET_ID, SRC_SCENE_ID } from "./element/src-document";
export { downloadBlob } from "./element/download";
