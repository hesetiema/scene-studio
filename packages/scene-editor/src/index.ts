/**
 * `@scenio/scene-editor` core entry — zero DOM, zero `three`: document schema
 * and migrations, commands and history, the headless `SceneEditor` facade,
 * runtime contract types, `FakeRuntime`, and the asset loaders/cache.
 * Importing only this entry never loads `three` (enforced in CI).
 */
export { SCENE_EDITOR_VERSION } from "./bootstrap-version";
export {
  SCHEMA_VERSION,
  SceneDocumentSchema,
  SceneObjectSchema,
  ViewStateSchema,
  PrimitiveGeometrySchema,
  MaterialSchema,
  AdditionalLightSchema,
  type SceneDocument,
  type SceneObjectDTO,
  type SceneObjectType,
  type ViewState,
  type PrimitiveGeometry,
  type MaterialDTO,
  type AdditionalLightDTO,
  type EulerXYZ,
  type Vec3,
} from "./core/document/schema";
export {
  DEFAULT_VIEW_STATE,
  createDefaultViewState,
} from "./core/document/default-view";
export {
  applyViewPatch,
  createDocumentFromAsset,
  createEmptyDocument,
  createSceneDocument,
  assetDisplayName,
  type CreateDocumentFromAssetOptions,
  type CreateSceneDocumentOptions,
  type ViewPatch,
} from "./core/document/create";
export {
  createFileBundleUrl,
  type FileBundle,
  type FileBundleOptions,
} from "./assets/file-bundle";
export { assetFormatHint } from "./assets/format";
export {
  migrateSceneDocument,
  migrations,
  type Migration,
  type MigrationReport,
  type MigrationResult,
} from "./core/document/migrations";
export { parseSceneDocument, type ParseSceneDocumentOptions } from "./core/document/parse";
export { validateHierarchy } from "./core/document/hierarchy";
export { SceneEditorError, SceneErrorCode } from "./core/events/errors";
export { createConflictError, type ConflictDocuments } from "./core/events/conflict";
export {
  AssetCache,
  type AssetLoadContext,
  type AssetLoadProgress,
  type AssetLoader,
  type LoadedAsset,
} from "./assets/asset-cache";
export { AssetError, AssetErrorCode } from "./assets/asset-error";
export {
  createGltfAssetLoader,
  SUPPORTED_ASSET_FORMATS,
  type GltfAssetLoaderOptions,
  type MinimalGltfLoader,
} from "./assets/gltf-asset-loader";
export {
  createResolverAssetLoader,
  isResolvedAssetHandle,
  resolvedAssetUrl,
  type AssetResolveContext,
  type AssetResolver,
  type ResolvedAssetHandle,
  type ResolverAssetLoaderOptions,
} from "./assets/resolver-asset-loader";
export {
  createLazyDecoders,
  DEFAULT_DECODER_CDN,
  decoderCdn,
  DECODER_PAYLOAD_LAYOUT,
  type DecoderModules,
  type LazyDecoderBundle,
  type LazyDecoderOptions,
} from "./assets/lazy-decoders";
export {
  createUniversalAssetLoader,
  inspectModel,
  UNIVERSAL_SUPPORTED_FORMATS,
  type UniversalAssetLoaderOptions,
  type Supported3DFormat,
  type ModelMetadata,
} from "./assets/universal-asset-loader";
export type {
  SceneEditorPlugin,
  PluginContext,
  PluginEditorApi,
} from "./plugins/plugin";
export {
  CommandHistory,
  type Command,
  type HistoryCheckpoint,
  type HistoryState,
} from "./core/history/command-history";
export { TransformCommand } from "./core/commands/transform-command";
export {
  BatchTransformCommand,
  type BatchTransformEntry,
} from "./core/commands/batch-transform-command";
export { EditorController } from "./runtime/editor-controller";
export {
  createSceneEditor,
  type SceneEditor,
  type SceneEditorEventMap,
  type SceneEditorElementEventMap,
  type CreateSceneEditorOptions,
  type CloneObjectOptions,
} from "./runtime/create-scene-editor";
export { handleEditorKeyCommand, type KeyboardLike } from "./runtime/keyboard";
export { FakeRuntime } from "./runtime/fake-runtime";
export { DisposerStack } from "./runtime/disposer-stack";
export { LatestTaskGuard, type LatestTaskLease } from "./runtime/latest-task-guard";
export {
  createSceneToolExecutor,
  SCENE_TOOL_DEFINITIONS,
  type SceneToolCall,
  type SceneToolDefinition,
  type SceneToolExecutor,
  type SceneToolExecutorOptions,
  type SceneToolName,
  type SceneToolResult,
  type SceneToolTransactionResult,
} from "./runtime/agent-tools";
export { SelectionManager } from "./runtime/selection-manager";
export { TypedEventBus } from "./runtime/typed-event-bus";
export type {
  AnimationRuntimePort,
  CameraRuntimePort,
  CustomObjectDTO,
  DisplayModeId,
  EnvironmentPreset,
  ExportRuntimePort,
  FrameCallback,
  FrameInfo,
  InteractionRuntimePort,
  MorphTargetInfo,
  ObjectFactory,
  PresentationRuntimePort,
  RuntimeContract,
  RuntimeEventBus,
  RuntimeEventMap,
  SceneRuntimePort,
  Transform,
  TransformAxes,
  TransformSnap,
  TransformSpace,
  UpAxis,
} from "./runtime/runtime-contract";
export {
  LIGHTING_PRESETS,
  type LightingPreset,
  type LightingPresetId,
} from "./core/view/lighting-presets";
