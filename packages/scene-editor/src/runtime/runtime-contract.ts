import type {
  MaterialDTO,
  SceneDocument,
  SceneObjectDTO,
  Transform,
  ViewState,
} from "../core/document/schema";

export type { Transform } from "../core/document/schema";

/** Coordinate space used by the transform gizmo (`"world"` is the default). */
export type TransformSpace = "world" | "local";

/** Grid snap increments for the transform gizmo (`null` disables snapping for that axis). */
export interface TransformSnap {
  translation?: number | null;
  rotation?: number | null;
  scale?: number | null;
}

/** Per-axis visibility/freedom flags for the transform gizmo (all `true` by default). */
export interface TransformAxes {
  x?: boolean;
  y?: boolean;
  z?: boolean;
}

/** World vertical axis convention (`"y"` is glTF/three default; `"z"` covers CAD/GIS/ROS/KITTI). */
export type UpAxis = "y" | "z";

/**
 * Display transfer function. Presentation-only (never persisted in the scene
 * document): `none` keeps the raw linear output, `aces` is the filmic default
 * used by the preview path.
 */
export type ToneMappingMode = "none" | "linear" | "aces" | "agx" | "neutral";

/**
 * Viewport shading switch. `"studio"` is the identity: the materials the
 * document/asset declared. The rest are inspection overlays — presentation
 * only, never persisted, and they must cover batched instances too.
 */
export type DisplayModeId = "studio" | "xray" | "wireframe" | "normal" | "clay";

/**
 * Built-in studio IBL used when the view does not name an HDR:
 * `room` = three's warm `RoomEnvironment` (editor default),
 * `neutral` = grayscale softbox studio matching model-viewer's `neutral`.
 */
export type EnvironmentPreset = "room" | "neutral" | "legacy";

/**
 * Orbit limits in model-viewer terms (`min-camera-orbit` / `max-camera-orbit`):
 * `theta` = azimuth, `phi` = polar angle from +Y, both in **degrees**; `radius`
 * is the orbit distance in world units. A missing axis stays unlimited.
 */
export interface CameraOrbitLimits {
  theta?: readonly [number, number];
  phi?: readonly [number, number];
  radius?: readonly [number, number];
}

/** Pointer-verb switches, mirroring model-viewer's `disable-pan` / `disable-zoom`. */
export interface CameraControlsOptions {
  pan?: boolean;
  zoom?: boolean;
  limits?: CameraOrbitLimits;
  /**
   * Inertia after a gesture, as OrbitControls' `dampingFactor` (0..1; `0.08`
   * is the addon's own default). Omitted = no damping, i.e. the camera stops
   * the instant the pointer does.
   */
  damping?: number;
  /**
   * `orbit-sensitivity` (default 1): multiplier on the angle the pointer
   * produces. `0.5` = half speed, `0` = orbit frozen while pan/zoom still work,
   * negative = inverted (model-viewer's own use case: look around the inside of
   * a cave model at radius 0).
   */
  sensitivity?: number;
  /** `zoom-sensitivity` (default 1): multiplier on the zoom step; `0` freezes it. */
  zoomSensitivity?: number;
  /** `pan-sensitivity` (default 1): multiplier on the pan distance; `0` freezes it. */
  panSensitivity?: number;
}

/** model-viewer `auto-rotate` + `rotation-per-second` + `auto-rotate-delay`. */
export interface AutoRotateOptions {
  enabled: boolean;
  /** Degrees per second (`rotation-per-second`, default 30). */
  degreesPerSecond?: number;
  /** Idle time after a gesture before rotation resumes (`auto-rotate-delay`, ms). */
  delayMs?: number;
}

/**
 * Playback knobs a viewer host owns (never part of the document): the same
 * names model-viewer exposes as `autoplay` / `animation-name` /
 * `animation-crossfade-duration` / `pause-at-end`.
 */
export interface AnimationOptions {
  /** Play the first (or `clipName`) clip as soon as content mounts. */
  autoplay?: boolean;
  /** Clip to autoplay by name; `null`/missing = first clip. */
  clipName?: string | null;
  /** Crossfade between clips, in seconds (`0` = hard cut). */
  crossfadeSeconds?: number;
  /** One-shot playback that stops on the last frame instead of looping. */
  pauseAtEnd?: boolean;
}

/**
 * One clip in a multi-clip blend (`playAnimationBlend`).
 *
 * Weights are *shares*: the runtime normalizes them across the call, so
 * `[{ index: 0, weight: 1 }, { index: 1, weight: 1 }]` is a 50/50 blend.
 */
export interface AnimationBlendLayer {
  /** Clip index on the target object (`animations[].index`). */
  index: number;
  /** Relative share of the result; `0` mutes the layer. */
  weight: number;
  /** Per-layer multiplier on top of the global speed (default 1). */
  timeScale?: number;
}

/**
 * One glTF clip discovered on a mounted asset — model-viewer's
 * `availableAnimations`, except that it keeps the owner: a document may hold
 * several animated objects and each gets its own mixer.
 */
export interface AnimationClipInfo {
  /** Stable runtime id: `${objectId}#${index}`. */
  id: string;
  objectId: string;
  index: number;
  name: string;
  duration: number;
}

/**
 * One morph-target channel exposed to a host (`morphTargetInfluences[i]`).
 * Meshes are addressed by `(objectId, meshIndex)`: traversal order survives a
 * reload, mesh uuids do not.
 */
export interface MorphTargetInfo {
  /** Document object that owns the mesh. */
  objectId: string;
  /** Index among the object's morph-capable meshes, in traversal order. */
  meshIndex: number;
  meshName: string;
  /** Index within `morphTargetInfluences`. */
  targetIndex: number;
  /** glTF morph target name, or `Target n` when the asset omits it. */
  name: string;
  /** Current weight (glTF never declares influences outside 0..1). */
  influence: number;
  /**
   * `true` while the playing clip writes this channel — manual weights are
   * overwritten on the next frame, so `setMorphInfluence` refuses.
   */
  driven: boolean;
}

/**
 * One frame, as handed to {@link RuntimeContract.onFrame} callbacks.
 *
 * The same object is reused every frame — copy the numbers out if you retain
 * them past the callback.
 */
export interface FrameInfo {
  /**
   * Seconds since the previous frame, clamped to 0.1: a backgrounded tab must
   * not jump a host animation forward by seconds. The first frame reports `0`.
   */
  readonly delta: number;
  /**
   * Accumulated clamped `delta` since the loop started, seconds. Frozen while
   * rendering is paused, so it is safe as an animation clock.
   */
  readonly elapsed: number;
}

export type FrameCallback = (info: FrameInfo) => void;

/**
 * The DTO a `custom` object's factory receives (v6): the document object with
 * its `factory` name narrowed to a string. `params` is factory-owned and opaque
 * to the SDK.
 */
export type CustomObjectDTO = SceneObjectDTO & { type: "custom"; factory: string };

/**
 * Builds the live object for one `custom` document object (v6).
 *
 * The result is validated by the runtime, which is why the contract types it as
 * `unknown` — `runtime/` must not name three.js. A three host returns an
 * `Object3D` (or `{ object, dispose }` when it owns resources to release); the
 * `CustomObjectFactory` type exported from the `./three` entry spells that out.
 *
 * The document, not the factory, owns position/rotation/scale: the returned
 * object gets the DTO's transform applied after it comes back.
 */
export type ObjectFactory = (dto: CustomObjectDTO) => unknown;

export type RuntimeEventMap = {  "selection-change": { ids: string[] };
  "history-change": {
    canUndo: boolean;
    canRedo: boolean;
    dirty: boolean;
    lastCommand?: string;
  };
  /** One completed TransformControls drag (D15) — one command. */
  "transform-commit": {
    id: string;
    from: Transform;
    to: Transform;
  };
  /** One completed multi-select TransformControls drag — one batch command. */
  "batch-transform-commit": {
    transforms: readonly { id: string; from: Transform; to: Transform }[];
  };
  /** Fired when the user starts dragging the transform gizmo. */
  "gizmo-drag-start": { ids: string[] };
  /** Fired when the user finishes (or cancels/detaches) a transform gizmo drag. */
  "gizmo-drag-end": { ids: string[] };
  /** Fired when the renderer's WebGL context is lost and rendering pauses. */
  "context-lost": { reason: string };
  /** Fired after the renderer's WebGL context is restored and internal GPU state rebuilt. */
  "context-restored": Record<string, never>;
  /** Interaction-driven viewport change (never emitted by applyViewState, D22). */
  "view-change": { view: ViewState };
  /**
   * High-frequency camera sample while a view change is in flight (D22).
   * Opt-in via `setLiveViewEvents(true)`; never emitted by `applyViewState`,
   * and only when the camera actually moved (light/environment renders are not
   * sampled). Runtimes that do not support it simply never emit.
   */
  "view-changing": { view: ViewState };
  /**
   * Camera pose sample, emitted whenever the camera actually moved — including
   * auto-rotate, which has no gesture. Cheap (six numbers, once per rendered
   * frame); the full {@link ViewState} sample stays opt-in on `view-changing`.
   * Never emitted while `applyViewState` runs (that is not user motion).
   */
  "camera-change": ViewState["camera"];
  /**
   * Aggregate progress for the load in flight (0..1). Coarse by design: byte
   * progress is spread across the document's meshes, so it stays monotonic.
   */
  "load-progress": { totalProgress: number; reason: string };
  /** The current document finished loading; the runtime is renderable. */
  load: { sceneId: string };
  /**
   * A requested capability fell back to a cheaper path instead of failing:
   * `ibl` when PMREM has no WebGL context, `contact-shadow` when the renderer
   * cannot render targets, `webgpu` when a `WebGPURenderer` silently built its
   * WebGL2 backend. Fired at most once per capability, and only when something
   * actually asked for it — not a substitute for `error`: the scene rendered,
   * just not the way the host asked.
   */
  "capability-degraded": {
    capability: "ibl" | "webgpu" | "contact-shadow";
    reason: string;
  };
  /**
   * Playback transport transitions, mirroring model-viewer's animation events.
   * Low frequency (once per clip start, wrap or end), so they are always on.
   * `pause` and `finished` carry nothing: a viewer starts paused, so `pause`
   * only fires when playback was actually stopped (never on load).
   */
  play: { objectId: string; index: number; name: string };
  pause: null;
  /** `count` is the wrap count of the clip in flight, starting at 1. */
  loop: { count: number; name: string };
  finished: { objectId: string; name: string };
  error: { code: string; message: string; cause?: unknown };
};

export interface RuntimeEventBus {
  on<K extends keyof RuntimeEventMap>(
    type: K,
    handler: (payload: RuntimeEventMap[K]) => void,
  ): () => void;
  emit<K extends keyof RuntimeEventMap>(type: K, payload: RuntimeEventMap[K]): void;
}

/**
 * Scene graph & document projection port: mounting, incremental edits,
 * custom object factories, and world-space content bounds.
 */
export interface SceneRuntimePort {
  loadDocument(doc: SceneDocument): Promise<void>;
  applyTransform(id: string, t: Transform): void;
  /**
   * Register the builder behind a `custom` document object (v6), keyed by the
   * DTO's `factory` name. Returns an unregister function; re-registering a name
   * replaces it.
   *
   * The registry is read when an object is mounted, so registering before
   * `loadDocument()` (or before an `add` command) is what matters — objects
   * already on screen are not rebuilt. A document naming a factory this runtime
   * does not know fails that object loudly rather than rendering a placeholder.
   *
   * Optional: a runtime that cannot host foreign objects omits it.
   */
  registerObjectFactory?(name: string, factory: ObjectFactory): () => void;
  /** World-space size of the mounted content (`0` per axis when empty). */
  dimensions?(): { width: number; height: number; depth: number };

  // --- Incremental editing (optional) ---------------------------------------
  // Whole-document runtimes omit these; the commands that need them raise a
  // `lifecycle` error instead of silently editing the document without a scene.

  /**
   * Mount one object. Asset-backed objects resolve once mounted; a failure
   * rejects and the facade surfaces it on the `error` event.
   */
  addObject?(dto: SceneObjectDTO): void | Promise<void>;
  /** Unmount one object. Cascade ordering stays with the caller. */
  removeObject?(id: string): void;
  /** Re-attach an object under another parent (`undefined` = scene root). */
  reparent?(id: string, parentId: string | undefined): void;
  /** Replace or clear one object's material override. */
  setMaterial?(id: string, material: MaterialDTO | undefined): void;
  /**
   * Update a `custom` object's `params` in place via its factory handle's
   * optional `update(params, dto)` hook, avoiding teardown + remount on
   * high-frequency appearance changes. Returns `true` when an updater ran.
   */
  updateObjectParams?(id: string, params: Record<string, unknown> | undefined): boolean;
}

/**
 * Camera, framing, turntable, embedded asset cameras, and 3D↔2D point projection.
 */
export interface CameraRuntimePort {
  /** Current camera/lights/environment as a persistable snapshot (D22). */
  getViewState(): ViewState;
  /** Apply a persisted view without raising view-change (D22). */
  applyViewState(view: ViewState): void;
  /**
   * Toggle high-frequency `view-changing` sampling (default off).
   * Optional: runtimes without live sampling omit it and hosts fall back to
   * `view-change` only.
   */
  setLiveViewEvents?(enabled: boolean): void;
  /**
   * Pointer/limit policy for the orbit controls (model-viewer `disable-pan`,
   * `disable-zoom`, `min/max-camera-orbit`). Optional: runtimes without user
   * controls ignore it.
   */
  setCameraControls?(options: CameraControlsOptions): void;
  /** Auto-rotation; `null` stops it. Optional for the same reason as above. */
  setAutoRotate?(options: AutoRotateOptions | null): void;
  /**
   * Ease the camera to a pose instead of snapping (model-viewer interpolates
   * `camera-orbit` / `camera-target` writes; `decayMs` is `interpolation-decay`).
   * Purely presentational: this never writes `view.camera`.
   */
  smoothViewTo?(view: ViewState["camera"], decayMs: number): void;
  /** Land on the last eased goal immediately (model-viewer `jumpCameraToGoal()`). */
  jumpCameraToGoal?(): void;
  /**
   * Undo the turntable's accumulated yaw (model-viewer
   * `resetTurntableRotation()`): the model faces front again without disturbing
   * the orbit the user dragged to. No-op when the turntable never ran.
   */
  resetTurntableRotation?(theta?: number): void;
  /** Fit the camera to the current content bounds (preview / "reset view"). */
  autoFrame?(): void;
  /**
   * Viewer framing, model-viewer style: `field-of-view="auto"` (30° landscape,
   * 45° portrait) plus `camera-orbit="auto auto auto"` (front, 15° elevation,
   * 105% of the ideal fit). Editors keep `autoFrame()` — it respects the
   * document's own FOV.
   */
  frameViewer?(): void;
  /**
   * Canvas-local CSS-pixel projection of a world point; `visible: false` when it
   * is behind the camera. Drives `slot="hotspot-*"` anchors.
   *
   * `z` is the NDC depth of the projected point (`-1`…`1`), which
   * `queryHotspot()` forwards as `canvasPosition.z`, the way model-viewer does.
   */
  projectPoint?(
    point: readonly [number, number, number],
  ): { x: number; y: number; z?: number; visible: boolean };
  /**
   * `projectPoint` plus the camera-facing test a hotspot's `data-normal` asks
   * for: `facingCamera` is `(camera − point) · normal >= 0`, i.e. false once the
   * surface turns away. Both the point and the normal are world-space, matching
   * `positionAndNormalFromPoint()`.
   */
  projectHotspot?(
    point: readonly [number, number, number],
    normal: readonly [number, number, number],
  ): { x: number; y: number; z?: number; visible: boolean; facingCamera: boolean };
  /** World-space hit point + surface normal under a client coordinate. */
  positionAndNormalFromPoint?(
    clientX: number,
    clientY: number,
  ): { position: [number, number, number]; normal: [number, number, number] } | null;
  /**
   * Camera names authored inside the loaded asset(s) — glTF `node.camera`.
   * Empty when the asset declares none.
   */
  readonly cameras?: string[];
  /** Active embedded camera; `null` = the document/orbit view. */
  readonly cameraName?: string | null;
  /**
   * Look through an authored camera (`null` restores the previous orbit view).
   * Names set before the asset loads are remembered, not dropped.
   */
  setCameraByName?(name: string | null): boolean;
}

/**
 * Authoring interaction port: selection, picking, gizmo configuration, and touch policy.
 */
export interface InteractionRuntimePort {
  clearSelection(): void;
  select(ids: string[]): void;
  pick(clientX: number, clientY: number): string | null;
  /**
   * Authoring interactions on/off: the transform gizmo (and anything else that
   * only makes sense while editing) mounts only while this is `true`.
   *
   * The element drives it from its `mode` attribute — a viewer renders the model
   * and keeps orbit/zoom, but shows no selection axes. Optional: runtimes
   * without authoring chrome ignore it.
   */
  setInteractive?(interactive: boolean): void;
  /** Switch gizmo transform mode (`"translate"` | `"rotate"` | `"scale"`). */
  setTransformMode?(mode: "translate" | "rotate" | "scale"): void;
  /** Current gizmo coordinate space (`"world"` default). */
  readonly transformSpace?: TransformSpace;
  /** Switch gizmo coordinate space (`"world"` or `"local"`). */
  setTransformSpace?(space: TransformSpace): void;
  /** Current gizmo snap increments (`null`/omitted disables an axis). */
  readonly transformSnap?: TransformSnap;
  /** Set gizmo snap increments (`null` disables snapping for that axis). */
  setTransformSnap?(snap: TransformSnap): void;
  /** Current gizmo axis visibility flags (`{ x: true, y: true, z: true }` by default). */
  readonly transformAxes?: Readonly<Required<TransformAxes>>;
  /** Constrain which axes the transform gizmo exposes (e.g. `{ x: false, y: false, z: true }`). */
  setTransformAxes?(axes: TransformAxes): void;
  /** `true` while the user is actively dragging the transform gizmo. */
  readonly isGizmoDragging?: boolean;
  /**
   * `touch-action` on the canvas. The orbit addon hard-codes `none` when it
   * connects, so this must be re-assertable after mount, not just DOM styling.
   */
  setTouchAction?(value: string): void;
}

/**
 * Presentation-only viewport overrides (never persisted into the document):
 * batching toggle, tone mapping, exposure, shading, explode, environment/skybox, variants.
 */
export interface PresentationRuntimePort {
  /**
   * Merge repeated primitive meshes into shared `InstancedMesh`es (draw-call
   * batching). Live: `false` gives every object its own draw call back without
   * a reload, `true` re-absorbs whatever is eligible.
   *
   * Purely a draw-time detail — the document, picking, framing and export are
   * unaffected either way. Optional: runtimes without batching ignore it.
   */
  setInstancing?(enabled: boolean): void;
  /** Display transfer function; presentation-only, never persisted. */
  setToneMapping?(mode: ToneMappingMode): void;
  /** Exposure multiplier applied on top of the tone mapping. */
  setExposure?(value: number): void;
  /**
   * Viewport shading (`display-mode`). `"studio"` restores whatever the
   * document/asset declared; the other modes swap every rendered mesh —
   * including `InstancedMesh` batches — to a shared override material.
   * Presentation only: the document is never touched.
   */
  setDisplayMode?(mode: DisplayModeId): void;
  /** Currently applied shading mode; `"studio"` when never set. */
  readonly displayMode?: DisplayModeId;
  /**
   * Component explode (`explode`, 0..1). Objects are offset from their
   * document positions — a preview, never a document write; the runtime resets
   * to 0 when a document loads, and batched instances follow via `markDirty`.
   */
  setExplode?(factor: number): void;
  /** Current explode factor (0..1, default 0). */
  readonly explode?: number;
  /**
   * Swap the built-in studio IBL (model-viewer's `environment-image` parity).
   * Inert while the view supplies its own HDR; environments without a
   * procedural probe simply ignore it.
   */
  setEnvironmentPreset?(preset: EnvironmentPreset): void;
  /**
   * `environment-image` naming a file: reflections from that HDR/EXR/panorama,
   * backdrop untouched. `null` hands the IBL back to the preset (or to the
   * document's own HDR). Last call wins; a broken file keeps the studio.
   */
  setEnvironmentImage?(url: string | null): void;
  /**
   * `skybox-image`: the visible backdrop. `asEnvironment` mirrors model-viewer —
   * a skybox with no explicit `environment-image` also lights the model, from
   * the same download. `null` removes it.
   */
  setSkyboxImage?(url: string | null, options: { asEnvironment: boolean }): void;
  /**
   * Variant names declared by the loaded asset(s) — `KHR_materials_variants`,
   * model-viewer's `availableVariants`. Empty when the asset declares none.
   */
  readonly variants?: string[];
  /** Currently applied variant; `null` = the asset's own materials. */
  readonly variantName?: string | null;
  /**
   * Switch to a declared variant; `null` restores the defaults. Warmup calls
   * before the asset loads are remembered, not dropped.
   */
  setVariant?(name: string | null): boolean;
}

/**
 * Playback transport, morph channels, per-frame hook, and rendering pause port.
 */
export interface AnimationRuntimePort {
  /** Playback transport options (autoplay / crossfade / pause-at-end). */
  setAnimationOptions?(options: AnimationOptions): void;

  // --- Playback transport (optional) ----------------------------------------
  // model-viewer's animation surface (`availableAnimations` / `animationName` /
  // `paused` / `play()` / `pause()` / `currentTime` / `timeScale`). Runtimes
  // without an animation rig omit the whole block; the element then reports an
  // empty clip list instead of pretending to play something.

  /** Clips on the mounted content, in document order. */
  readonly animations?: AnimationClipInfo[];
  /** `true` while a clip is advancing the mixers. */
  readonly animationPlaying?: boolean;
  /** Playhead of the active clip, seconds. */
  readonly animationTime?: number;
  /** Duration of the active clip, seconds (`0` = nothing active). */
  readonly animationDuration?: number;
  /** Playback rate multiplier (`timeScale`). */
  readonly animationSpeed?: number;
  /**
   * Start a clip from its first frame. `objectId: null` picks the first object
   * that has clips, `index` defaults to the first clip.
   */
  playAnimation?(objectId?: string | null, index?: number): boolean;
  /** Start a clip by name (case-insensitive); `false` when no clip matches. */
  playAnimationByName?(name: string): boolean;
  /**
   * Play several clips of one object at once with normalized weights (a walk
   * cycle plus an upper-body gesture). A single layer behaves exactly like
   * `playAnimation`.
   */
  playAnimationBlend?(
    layers: readonly AnimationBlendLayer[],
    objectId?: string | null,
  ): boolean;
  /** Layers currently playing, heaviest first; empty when nothing is active. */
  readonly animationBlend?: readonly AnimationBlendLayer[];
  /** Hold the playhead where it is; rendering continues. */
  pauseAnimations?(): void;
  /** Continue the paused clip without rewinding; `false` when nothing is loaded. */
  resumeAnimations?(): boolean;
  /** Scrub the active clip (seconds, clamped to its duration). */
  setAnimationTime?(seconds: number): void;
  /** Playback rate multiplier; `0` freezes the mixer. */
  setAnimationSpeed?(speed: number): void;
  /**
   * Stop/resume drawing without losing state (off-screen element, hidden tab).
   * Implementations should keep the camera, clip time and loops intact and draw
   * one frame immediately on resume.
   */
  setRenderingPaused?(paused: boolean): void;
  /**
   * Run `callback` once per rendered frame — after the animation mixers advance
   * and before the draw, so mutations it makes land in the same frame.
   *
   * This is the only hook that turns a document into your own motion: the
   * runtime owns the loop and exposes no scene graph, so a host cannot write a
   * frame of its own any other way.
   *
   * **On-demand rendering stays on-demand.** The runtime drives
   * `requestAnimationFrame` only while a clip plays or at least one callback is
   * subscribed; the returned function unsubscribes, and the last unsubscribe
   * parks the loop. An idle viewer still costs zero frames.
   *
   * Optional: a runtime without a frame loop omits it, and a host that needs
   * per-frame work must then drive its own loop.
   */
  onFrame?(callback: FrameCallback): () => void;
  /** Morph channels on the mounted content, with weights and animation state. */
  readonly morphTargets?: MorphTargetInfo[];
  /**
   * Set one morph weight. Returns `false` when the channel is gone or a playing
   * clip drives it — an animated value would snap back on the next frame.
   */
  setMorphInfluence?(
    objectId: string,
    meshIndex: number,
    targetIndex: number,
    value: number,
  ): boolean;
}

/**
 * Snapshot capture and document-faithful 3D export port.
 */
export interface ExportRuntimePort {
  /** Render, then capture the canvas as a data URL. */
  toDataURL?(type?: string, quality?: number): string;
  /** Render, then capture the canvas as a Blob. */
  toBlob?(type?: string, quality?: number): Promise<Blob | null>;
  /** Export the document objects as GLB (`binary` default) or `.gltf` JSON. */
  exportScene?(options?: { binary?: boolean }): Promise<ArrayBuffer | string>;
  /**
   * Export a **document** as a Blob — the counterpart of {@link exportScene}
   * that serializes stored transforms instead of the live ones, so preview-only
   * state (explode offsets, display-mode materials, a gizmo mid-drag) never
   * leaks into the file. `gltf` / `glb` / `obj`; clips stay with the asset.
   *
   * Optional because exporting is a host concern: a custom runtime that only
   * paints pixels simply omits it, and `SceneEditorElement#exportScene()`
   * rejects with a clear message instead of returning something wrong.
   */
  exportDocument?(
    doc: SceneDocument,
    options?: { format?: "glb" | "gltf" | "obj" },
  ): Promise<Blob>;
}

/**
 * The only seam between Core/Element and any concrete runtime (D5).
 * Composed from six orthogonal capability ports so custom runtimes and readers
 * can reason about each capability domain independently while keeping one flat
 * contract surface.
 */
export interface RuntimeContract
  extends SceneRuntimePort,
    CameraRuntimePort,
    InteractionRuntimePort,
    PresentationRuntimePort,
    AnimationRuntimePort,
    ExportRuntimePort {
  flushDisposers(): void;

  /**
   * Request a coalesced next-frame draw via the runtime's `FrameLoop`.
   * Unlike a synchronous `render()`, calling `invalidate()` multiple times in
   * the same tick coalesces into a single draw.
   */
  invalidate?(): void;

  readonly events: RuntimeEventBus;

  /**
   * The GPU renderer handle (three's `WebGLRenderer` / `WebGPURenderer`).
   *
   * Only asset loaders need it: `KTX2Loader.detectSupport()` must probe the
   * device before it can pick a compressed texture target, and guessing would
   * produce unreadable textures. Optional — a runtime that omits it simply
   * keeps KTX2 a host responsibility.
   */
  readonly renderer?: unknown;

  /**
   * Which backend actually draws. `"webgl"` also covers a `WebGPURenderer` that
   * silently fell back to its WebGL2 backend — pair it with the
   * `capability-degraded` event rather than guessing from the handle.
   */
  readonly rendererBackend?: "webgl" | "webgpu" | "unknown";
}
