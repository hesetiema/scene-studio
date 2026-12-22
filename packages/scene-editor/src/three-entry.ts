/**
 * `@scenio/scene-editor/three` — the three.js runtime adapter: `ThreeRuntime`,
 * renderer helpers, document export, picking, and the composable viewer rigs
 * (`create*Rig`, instancing, shared resources, asset merge) for hosts that
 * assemble their own runtime or extend the default one.
 */
export {
  ThreeRuntime,
  type ThreeRuntimeOptions,
  type TransformMode,
  type TransformSpace,
  type TransformSnap,
  type OrbitControlsLike,
  type AnimationClipInfo,
  type AnimationBlendInfo,
  type AnimationBlendLayer,
  type DisplayModeId,
} from "./three/three-runtime";
export { createRenderer, type CreateRendererOptions } from "./three/create-renderer";
export {
  createDocumentGroup,
  exportDocumentBlob,
  exportGroupBlob,
  sanitizeName,
  type DocumentExportFormat,
  type DocumentObjectSource,
} from "./three/document-export";
export type { RendererHandle } from "./three/renderer-handle";
export {
  initRenderer,
  isThenable,
  resolveRenderer,
  resolveRendererSync,
  type RendererFactory,
} from "./three/resolve-renderer";
export {
  createTransformControlsBinding,
  type TransformControlsBinding,
  type TransformControlsBindingOptions,
  type TransformControlsLike,
  type TransformSnapshot,
} from "./three/transform-controls-binding";
export { createPicker, type Picker, type PickerOptions, type RaycastHit } from "./three/picker";
export {
  createSharedResourcePool,
  primitiveSignature,
  type SharedResourcePool,
  type SharedResourceStats,
} from "./three/viewer/shared-resources";
export {
  createDisplayRig,
  type DisplayRig,
  type DisplayRigOptions,
} from "./three/viewer/display-rig";
export {
  createExplodeRig,
  type ExplodeRig,
  type ExplodeRigOptions,
} from "./three/viewer/explode-rig";
export {
  mergeAssetMeshes,
  type AssetMergeHandle,
  type AssetMergeOptions,
} from "./three/viewer/asset-merge";
export {
  applyMaterialFields,
  applyMaterialOverride,
  createPrimitiveGeometry,
  createPrimitiveObject,
  type PlaceholderObject,
} from "./three/viewer/object-factory";
export {
  createSelectionHighlightPlugin,
  type SelectionHighlightOptions,
} from "./three/selection-highlight-plugin";

// Composable viewer rigs — the same split ThreeRuntime uses internally.
export {
  createCameraRig,
  type CameraRig,
  type CameraRigOptions,
  type CameraView,
} from "./three/viewer/camera-rig";
export {
  createLightingRig,
  type LightingRig,
  type LightingView,
} from "./three/viewer/lighting-rig";
export {
  createEnvironmentRig,
  type EnvironmentRig,
  type EnvironmentView,
} from "./three/viewer/environment-rig";
export {
  createObjectStore,
  type CustomObjectFactory,
  type ObjectStore,
  type ObjectStoreOptions,
} from "./three/viewer/object-store";
export {
  createContactShadowRig,
  type ContactShadowRig,
  type ContactShadowOptions,
} from "./three/viewer/contact-shadow";
export { createGizmoRig, type GizmoRig, type GizmoRigOptions, type GizmoControls } from "./three/viewer/gizmo-rig";
export { createAnimationRig, type AnimationRig } from "./three/viewer/animation-rig";
export { createRenderLoop, type RenderLoop, type RenderLoopOptions } from "./three/viewer/render-loop";
export {
  createFrameLoop,
  DEFAULT_MAX_DELTA,
  type FrameLoop,
  type FrameLoopOptions,
} from "./three/viewer/frame-loop";
export {
  collectEmbeddedCameras,
  orbitTargetFor,
  type EmbeddedCamera,
} from "./three/viewer/embedded-cameras";
export { createMorphRig, type MorphRig, type MorphRigOptions } from "./three/viewer/morph-rig";
