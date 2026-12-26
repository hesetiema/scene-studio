import * as THREE from "three";
import type {
  ContactShadowDTO,
  MaterialDTO,
  SceneDocument,
  SceneObjectDTO,
  ViewState,
} from "../core/document/schema";
import type {
  AnimationBlendLayer,
  AnimationOptions,
  AutoRotateOptions,
  CameraControlsOptions,
  DisplayModeId,
  EnvironmentPreset,
  FrameCallback,
  MorphTargetInfo,
  ObjectFactory,
  RuntimeContract,
  RuntimeEventMap,
  ToneMappingMode,
  Transform,
  TransformAxes,
  UpAxis,
} from "../runtime/runtime-contract";
import { TypedEventBus } from "../runtime/typed-event-bus";
import { SceneEditorError, SceneErrorCode } from "../core/events/errors";
import type { RendererHandle } from "./renderer-handle";
import { resolveRenderer, type RendererFactory } from "./resolve-renderer";
import type { Picker } from "./picker";
import type { AssetCache } from "../assets/asset-cache";
import { createRigSet } from "./assembly";
import { TONE_MAPPINGS } from "./tone-mapping";
import type { CameraRig, CameraView, OrbitControlsLike } from "./viewer/camera-rig";
import type { LightingRig } from "./viewer/lighting-rig";
import type { EnvironmentRig } from "./viewer/environment-rig";
import type { ObjectStore } from "./viewer/object-store";
import { createInstancingRig, type InstancingRig } from "./viewer/instancing-rig";
import type { SharedResourcePool, SharedResourceStats } from "./viewer/shared-resources";
import { measureFraming } from "./viewer/framing";
import type { ContactShadowRig } from "./viewer/contact-shadow";
import type {
  GizmoControls,
  GizmoRig,
  TransformMode,
  TransformSnap,
  TransformSpace,
} from "./viewer/gizmo-rig";
import type { AnimationClipInfo, AnimationRig } from "./viewer/animation-rig";
import type { CustomRenderFn, RenderLoop } from "./viewer/render-loop";
import { createFrameLoop, RenderDirty, type FrameLoop } from "./viewer/frame-loop";
import { collectEmbeddedCameras, orbitTargetFor } from "./viewer/embedded-cameras";
import type { MorphRig } from "./viewer/morph-rig";
import type { DisplayRig } from "./viewer/display-rig";
import type { ExplodeRig } from "./viewer/explode-rig";
import { exportDocumentBlob } from "./document-export";

export type { OrbitControlsLike } from "./viewer/camera-rig";
export type { TransformMode, TransformSpace, TransformSnap, TransformAxes } from "./viewer/gizmo-rig";
export type { UpAxis } from "../runtime/runtime-contract";
export type { AnimationClipInfo, AnimationBlendInfo } from "./viewer/animation-rig";
export type { AnimationBlendLayer } from "../runtime/runtime-contract";
export type { DisplayModeId } from "../runtime/runtime-contract";
export type { EmbeddedCamera } from "./viewer/embedded-cameras";

export interface ThreeRuntimeOptions {
  canvas: HTMLCanvasElement;
  /**
   * Pre-built handle, already awaited. `ThreeRuntime.create()` fills this after
   * it resolves the factory, and it wins over `rendererFactory`.
   */
  renderer?: RendererHandle;
  /**
   * Injectable seam: defaults to real WebGLRenderer via createRenderer (D1).
   *
   * May return a Promise — `WebGPURenderer` needs `await renderer.init()` before
   * its first frame. The synchronous constructor cannot await, so a promise is
   * only accepted through `await ThreeRuntime.create(options)`; passing one to
   * `new ThreeRuntime()` raises `RENDER_INIT_FAILED` with that hint.
   *
   * WebGPU stays a host opt-in: create the renderer, let `create()` finish
   * `init()`, and check `runtime.rendererBackend` — a device that is missing
   * falls back to WebGL2 and reports `capability-degraded`, never silently.
   */
  rendererFactory?: RendererFactory;
  /** Injectable seam: defaults to real three OrbitControls. */
  orbitControlsFactory?: (
    camera: THREE.Camera,
    domElement: HTMLElement,
  ) => OrbitControlsLike | null;
  /** Injectable seam: defaults to real three TransformControls. */
  transformControlsFactory?: (
    camera: THREE.Camera,
    domElement: HTMLElement,
  ) => GizmoControls;
  /** Disable viewport controls (headless / unit tests). */
  enableControls?: boolean;
  /**
   * Mount the transform gizmo (default `true`). A viewer — `<scene-editor src>`
   * or any read-only host — passes `false`: orbit/zoom stay, the selection axes
   * do not exist. Can be switched later with `setInteractive()`.
   */
  interactive?: boolean;
  /** Optional asset cache for assetId-based mesh loading (D11/D12). */
  assetCache?: AssetCache;
  /**
   * Collapse repeated primitive meshes into `InstancedMesh`es (default `true`).
   *
   * A scene of 5 000 identical boxes is 5 000 draw calls and one instanced
   * call; the objects keep their identity, transforms, picking and export.
   * Pass `false` when a host inspects the scene graph and expects one visible
   * mesh per document object.
   */
  instancing?: boolean;
  /**
   * Pool used to dedupe placeholder geometry and base materials (default: one
   * per runtime). Pass a shared pool when several runtimes should reuse the
   * same buffers — the caller then owns its lifetime and must dispose it after
   * every runtime using it has.
   */
  resources?: SharedResourcePool;
  /**
   * assetId → URL for **environment** assets (`view.environment.hdr` /
   * `.skybox`). Mesh assets go through `assetCache`; the environment rig only
   * needs a URL, so it takes the resolver directly.
   */
  resolveAsset?: (assetId: string) => Promise<string>;
  /** Initial gizmo mode (default `"translate"`). */
  transformMode?: TransformMode;
  /**
   * Opt-in high-frequency `view-changing` samples (default `false`). Off by
   * default because it fires on every damped frame; hosts that only need the
   * settled view use `view-change`.
   */
  liveViewEvents?: boolean;
  /**
   * Display transfer function (default `"none"` = three's raw output). The
   * preview path (`<scene-editor src>`) opts into `"aces"`.
   */
  toneMapping?: ToneMappingMode;
  /** Exposure multiplier applied on top of the tone mapping. */
  exposure?: number;
  /**
   * Built-in studio IBL (default `"room"`). The preview path opts into
   * `"neutral"`, the grayscale studio model-viewer ships as its default.
   */
  environmentPreset?: EnvironmentPreset;
  /**
   * World vertical axis (default `"y"`). Pass `"z"` for Z-up domains
   * (autonomous driving / KITTI / ROS / GIS / CAD): sets `camera.up = (0,0,1)`,
   * lays the floor `GridHelper` on the XY plane, rotates turntable yaw around
   * `+Z`, and frames from the Z-up front direction.
   */
  upAxis?: UpAxis;
  /**
   * Automatically derive `camera.near` / `camera.far` from camera distance and
   * content + overlay bounds on every draw (default `true`). Set `false` when
   * the host owns clip planes manually.
   */
  autoClipPlanes?: boolean;
}

/**
 * model-viewer's `field-of-view="auto"` framing FOV, in degrees. Constant
 * across aspects; see `frameViewer()`.
 */
const VIEWER_FRAMED_FOV = 30;
/**
 * model-viewer's default `camera-orbit` radius is `auto` → 105% of the ideal
 * distance, so its sphere leaves 5% of breathing room at the tangent point.
 */
const VIEWER_RADIUS_RATIO = 1.05;

/**
 * Production RuntimeContract implementation backed by three.js (WebGLRenderer, D1).
 *
 * Deliberately thin: each engine concern lives in a rig under `./viewer/`
 * (camera, lighting, environment, gizmo, objects, animation, render loop), the
 * same split a standalone glTF viewer uses. Scene/camera/lights/grid are engine
 * state — never persisted (D3).
 */
export class ThreeRuntime implements RuntimeContract {
  readonly events = new TypedEventBus();
  readonly scene = new THREE.Scene();
  /**
   * Managed read-only overlay group for high-frequency host visualizations
   * (point clouds, voxels, trajectories, debug helpers) that must not enter
   * the document, picking, gizmo selection, contact shadows, or export.
   * Its bounds are included in automatic `near/far` clip-plane estimation.
   */
  readonly overlayRoot = new THREE.Group();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: RendererHandle;
  readonly #canvas: HTMLCanvasElement;
  readonly #cameraRig: CameraRig;
  readonly #lighting: LightingRig;
  readonly #environment: EnvironmentRig;
  readonly #objects: ObjectStore;
  /** Draw-call batching for repeated primitives; `null` when disabled. */
  #batcher: InstancingRig | null;
  /** Placeholder geometry / base-material dedupe for the whole runtime. */
  readonly #resources: SharedResourcePool;
  /** Only a pool this runtime created is disposed on teardown. */
  readonly #ownsResources: boolean;
  readonly #contactShadow: ContactShadowRig;
  readonly #gizmo: GizmoRig;
  readonly #animation: AnimationRig;
  readonly #morph: MorphRig;
  readonly #picker: Picker;
  readonly #display: DisplayRig;
  readonly #explode: ExplodeRig;
  /** Last loaded document — the explode baseline reads object positions from it. */
  #document: SceneDocument | null = null;

  #renderLoop: RenderLoop | null = null;
  #selectedIds: string[] = [];
  /** Suppresses view-change while applyViewState mutates the camera (D22). */
  #applyingView = false;
  #liveViewEvents: boolean;
  #toneMapping: ToneMappingMode;
  #exposure: number | null = null;
  /** Last camera sample, so static re-renders do not fake a camera move. */
  #lastCameraSample: CameraView | null = null;
  #transformMode: TransformMode;
  #transformSpace: TransformSpace = "world";
  #multiPivot: THREE.Group | null = null;
  #multiDrag: {
    pivotInitialInverse: THREE.Matrix4;
    entries: Array<{
      id: string;
      object: THREE.Object3D;
      from: Transform;
      initialWorldMatrix: THREE.Matrix4;
      parentInverseWorldMatrix: THREE.Matrix4;
    }>;
  } | null = null;
  /** Authoring chrome on/off (gizmo). Viewers run with `false`. */
  #interactive: boolean;
  readonly #upAxis: UpAxis;
  #autoClipPlanes: boolean;
  #gizmoDragging = false;
  #disposed = false;
  /** True while `exportScene()` or `exportDocument()` is in flight. */
  #exporting = false;
  /** Kept so the gizmo can be re-mounted after `setInteractive(true)`. */
  readonly #gizmoFactory: ThreeRuntimeOptions["transformControlsFactory"];
  /** Content radius cache for clip planes; invalidated on graph edits. */
  #contentRadius: number | null = null;
  /** Transport policy (autoplay / crossfade / pause-at-end); host-owned. */
  #animationOptions: AnimationOptions = {};
  /** Persisted contact-shadow settings; `undefined` = never declared (off). */
  #contactShadowView: ContactShadowDTO | undefined;
  #controlsReady: Promise<void>;
  #resolveControlsReady!: () => void;
  /** The one rAF loop: clips and host `onFrame` callbacks share it. */
  readonly #frameLoop: FrameLoop;
  #frameCallbacks = new Set<FrameCallback>();
  /**
   * Named builders for `custom` document objects (v6). Read at mount time, so a
   * factory registered after a document loaded applies to the next load (or to
   * the next `add`), never retroactively to objects already on screen.
   */
  readonly #objectFactories = new Map<string, ObjectFactory>();
  /** Off-screen / hidden-tab pause; see `setRenderingPaused`. */
  #renderingPaused = false;
  /** True between `webglcontextlost` and `webglcontextrestored`. */
  #contextLost = false;
  /** Re-entrancy guard while `#drawFrame` executes `renderLoop.render()`. */
  #inDraw = false;
  #cleanupContextRecovery: (() => void) | null = null;
  /** Cameras authored inside the loaded asset(s), in traversal order. */
  #cameras: ReturnType<typeof collectEmbeddedCameras> = [];
  /** Active embedded camera, or `null` for the document/orbit view. */
  #cameraName: string | null = null;
  /** A name set before the asset loaded; applied on the next refresh. */
  #pendingCameraName: string | null = null;
  /** Orbit view to restore when leaving an embedded camera. */
  #savedOrbitView: CameraView | null = null;
  /** Degradations that happened before a host could subscribe. */
  #pendingDegradations: RuntimeEventMap["capability-degraded"][] = [];
  /** Each capability is reported once; a repeated skip is the same news. */
  readonly #degradedCapabilities = new Set<string>();
  /** False while the constructor is still building; set on its last line. */
  #constructed = false;
  readonly #scratchProject = new THREE.Vector3();
  readonly #scratchDragPos = new THREE.Vector3();
  readonly #scratchDragQuat = new THREE.Quaternion();
  readonly #scratchDragScale = new THREE.Vector3();
  readonly #scratchDragDelta = new THREE.Matrix4();
  readonly #scratchDragWorld = new THREE.Matrix4();
  readonly #scratchDragLocal = new THREE.Matrix4();
  readonly #emptyBox = new THREE.Box3();

  /**
   * Construct with a renderer that needs `await` before its first frame.
   *
   * `WebGPURenderer.init()` is exactly that, so `create()` awaits the factory,
   * finishes `init()`, and then hands the resolved handle to the synchronous
   * constructor. The default WebGL path never needs this and can keep using
   * `new ThreeRuntime(options)`.
   */
  static async create(options: ThreeRuntimeOptions): Promise<ThreeRuntime> {
    if (options.renderer !== undefined || options.rendererFactory === undefined) {
      return new ThreeRuntime(options);
    }
    const renderer = await resolveRenderer(options.rendererFactory, options.canvas);
    const rest: ThreeRuntimeOptions = { ...options };
    // The factory already ran; keeping it would build a second device.
    delete rest.rendererFactory;
    return new ThreeRuntime({ ...rest, renderer });
  }

  constructor(options: ThreeRuntimeOptions) {
    this.#canvas = options.canvas;
    this.#transformMode = options.transformMode ?? "translate";
    this.#interactive = options.interactive ?? true;
    this.#upAxis = options.upAxis ?? "y";
    this.#autoClipPlanes = options.autoClipPlanes ?? true;
    this.#gizmoFactory = options.transformControlsFactory;
    this.#liveViewEvents = options.liveViewEvents ?? false;
    this.#toneMapping = options.toneMapping ?? "none";
    if (options.exposure !== undefined) this.#exposure = Math.max(0, options.exposure);
    this.overlayRoot.name = "__scenio-overlay-root";
    this.scene.add(this.overlayRoot);
    this.#controlsReady = new Promise<void>((resolve) => {
      this.#resolveControlsReady = resolve;
    });

    // Creation order and wiring live in `./assembly`; this constructor only
    // hands over the runtime's callbacks and keeps the result.
    const rigs = createRigSet({
      scene: this.scene,
      options: { ...options, objectFactories: this.#objectFactories },
      events: this.events,
      hooks: {
        render: (force) => this.#render(force),
        scheduleFrame: () => this.#ensureAnimationLoop(),
        emitViewChanging: () => this.#emitViewChanging(),
        emitViewChange: () => this.#emitViewChange(),
        framingRoots: () => this.#framingRoots(),
        batchRoot: () => this.#batcher?.root() ?? null,
        documentObjects: () => this.#document?.objects ?? [],
        selectedObject: () => this.#selectedObject(),
        selectedId: () => this.#selectedIds[0],
        onGizmoDragStart: () => this.#onGizmoDragStart(),
        onGizmoDragChange: () => this.#onGizmoDragChange(),
        onGizmoDragEnd: () => this.#onGizmoDragEnd(),
        onGizmoCommit: (payload) => this.#onGizmoCommit(payload),
        emitCapabilityDegraded: (payload) => this.#reportDegradation(payload),
      },
    });

    this.camera = rigs.camera;
    this.renderer = rigs.renderer;

    // A `WebGPURenderer` with no device quietly builds its WebGL2 backend. That
    // is the one fallback a host cannot see, so it is reported here and the
    // event is held until a listener can exist (see `#flushDegradations`).
    const backend = rigs.renderer.backend;
    if (backend !== undefined && backend.isWebGPUBackend !== true) {
      this.#reportDegradation({
        capability: "webgpu",
        reason: "WebGPU is unavailable; the renderer fell back to its WebGL2 backend",
      });
    }
    this.#lighting = rigs.lighting;
    this.#environment = rigs.environment;
    this.#cameraRig = rigs.cameraRig;
    this.#renderLoop = rigs.renderLoop;
    this.#picker = rigs.picker;
    this.#animation = rigs.animation;
    this.#morph = rigs.morph;
    this.#batcher = rigs.batcher;
    this.#resources = rigs.resources;
    this.#ownsResources = rigs.ownsResources;
    this.#objects = rigs.objects;
    this.#display = rigs.display;
    this.#explode = rigs.explode;
    this.#contactShadow = rigs.contactShadow;
    this.#contactShadowView = rigs.contactShadowView;
    this.#gizmo = rigs.gizmo;

    // Created here, not in `assembly`: the keep-alive predicate reads all
    // continuous clock sources on one unified rAF (camera ease/turntable/settle,
    // clip transport, and host `onFrame` callbacks) and parks immediately when
    // every source goes idle.
    let clipPlaying = false;
    this.#frameLoop = createFrameLoop({
      step: (info, now) => {
        const cameraMoved = this.#cameraRig.stepBeforeDraw(now);
        clipPlaying = this.#animation.update(info.delta);
        if (clipPlaying) this.#contactShadow.invalidate();
        if (cameraMoved) this.#emitViewChanging();
      },
      draw: () => this.#drawFrame(),
      afterDraw: () => {
        this.#cameraRig.afterDraw();
      },
      shouldRun: () =>
        !this.#renderingPaused &&
        !this.#contextLost &&
        (clipPlaying || this.#frameCallbacks.size > 0 || this.#cameraRig.needsFrame),
    });

    // Seed the sampler so mounting never fakes a camera move.
    this.#lastCameraSample = this.#cameraRig.readView();

    if (options.enableControls !== false) {
      this.#initControls(options);
    } else {
      this.#resolveControlsReady();
    }

    this.resize();
    this.#wireContextRecovery();
    this.#constructed = true;
  }

  /** True while the canvas WebGL context is lost and awaiting restoration. */
  get contextLost(): boolean {
    return this.#contextLost;
  }

  /** Which backend actually draws; see {@link RuntimeContract.rendererBackend}. */
  get rendererBackend(): "webgl" | "webgpu" | "unknown" {
    const handle = this.renderer as RendererHandle | undefined;
    if (handle?.backend !== undefined) {
      return handle.backend.isWebGPUBackend === true ? "webgpu" : "webgl";
    }
    if (handle?.isWebGLRenderer === true) return "webgl";
    return "unknown";
  }

  /** Record a degradation; flush it once a host can be listening. */
  #reportDegradation(payload: RuntimeEventMap["capability-degraded"]): void {
    if (this.#degradedCapabilities.has(payload.capability)) return;
    this.#degradedCapabilities.add(payload.capability);
    if (this.#constructed) {
      this.events.emit("capability-degraded", payload);
      return;
    }
    this.#pendingDegradations.push(payload);
  }

  /**
   * Deliver what happened during construction. The first host-driven render is
   * the earliest moment a listener can exist, so construction-time skips
   * (`ibl` on a stub renderer, `webgpu` fallback) wait here instead of being
   * dropped.
   */
  #flushDegradations(): void {
    if (this.#pendingDegradations.length === 0) return;
    const pending = this.#pendingDegradations;
    this.#pendingDegradations = [];
    for (const payload of pending) this.events.emit("capability-degraded", payload);
  }

  /** Resolves when TransformControls (gizmo) is mounted, or immediately if disabled. */
  get controlsReady(): Promise<void> {
    return this.#controlsReady;
  }

  // -------------------------------------------------------------------------
  // Engine seams
  // -------------------------------------------------------------------------

  #canvasWidth = 0;
  #canvasHeight = 0;
  #customRenderOnResize: ((width: number, height: number) => void) | null = null;

  resize(width?: number, height?: number): void {
    const w = width || this.#canvas.clientWidth || this.#canvas.width || 1;
    const h = height || this.#canvas.clientHeight || this.#canvas.height || 1;
    this.#canvasWidth = w;
    this.#canvasHeight = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.#customRenderOnResize?.(w, h);
    this.#render();
  }

  render(): void {
    this.#render(true);
  }

  /**
   * Schedule a coalesced draw on the next animation frame via `FrameLoop`.
   * Unlike {@link render} (which draws synchronously immediately), calling
   * `invalidate()` multiple times in the same tick coalesces into one draw.
   */
  invalidate(): void {
    this.#render(false);
  }

  /** World vertical axis convention configured at construction (`"y"` or `"z"`). */
  get upAxis(): UpAxis {
    return this.#upAxis;
  }

  /** Whether `camera.near` / `camera.far` are derived automatically on each draw. */
  get autoClipPlanes(): boolean {
    return this.#autoClipPlanes;
  }

  /** Enable or disable automatic `camera.near` / `camera.far` derivation. */
  setAutoClipPlanes(enabled: boolean): void {
    if (this.#autoClipPlanes === enabled) return;
    this.#autoClipPlanes = enabled;
    if (enabled) {
      this.#invalidateContentBounds();
      this.#render();
    }
  }

  /**
   * Mount a read-only visualization object under {@link overlayRoot} (never
   * persisted, picked, gizmo-attached, or exported; included in clip-plane
   * bounds). Returns an idempotent disposer that detaches it and re-renders.
   */
  registerOverlay(object: THREE.Object3D): () => void {
    if (object.parent !== this.overlayRoot) {
      this.overlayRoot.add(object);
    }
    this.#invalidateContentBounds();
    this.#render();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (object.parent === this.overlayRoot) {
        this.overlayRoot.remove(object);
      }
      this.#invalidateContentBounds();
      this.#render();
    };
  }

  /**
   * Invalidate the cached scene + overlay bounds (e.g. after mutating a point
   * cloud buffer inside {@link overlayRoot}) and schedule a coalesced draw.
   */
  invalidateBounds(): void {
    this.#invalidateContentBounds();
    this.#render();
  }

  /**
   * Plug in a custom post-processing render pass (e.g. WebGL `EffectComposer.render()`)
   * without leaving the on-demand `FrameLoop` + `RenderDirty` scheduler.
   * Pass `options.onResize` to keep render targets synced with `resize()`.
   * Pass `null` to restore standard `renderer.render(scene, camera)`.
   */
  setCustomRender(
    fn: CustomRenderFn | null,
    options?: { onResize?: (width: number, height: number) => void },
  ): void {
    this.#customRenderOnResize = fn ? (options?.onResize ?? null) : null;
    this.#renderLoop?.setCustomRender(fn);
    if (fn && this.#canvasWidth > 0 && this.#canvasHeight > 0) {
      this.#customRenderOnResize?.(this.#canvasWidth, this.#canvasHeight);
    }
    this.#render();
  }

  /**
   * Stop drawing while the viewer is off-screen or the tab is hidden.
   *
   * Nothing is torn down: animation and turntable loops stop feeding frames,
   * the camera and clip time stay where they were, and the first frame after
   * resuming is rendered immediately so the canvas is never left blank.
   */
  setRenderingPaused(paused: boolean): void {
    if (paused === this.#renderingPaused) return;
    this.#renderingPaused = paused;
    if (this.#contextLost) return;
    this.#cameraRig.setActive(!paused);
    if (paused) {
      this.#stopAnimationLoop();
      return;
    }
    this.#render(true);
    if (this.#shouldKeepLoopRunning()) this.#ensureAnimationLoop();
  }

  /**
   * Run `callback` once per rendered frame. See
   * {@link RuntimeContract.onFrame} — the runtime already runs a loop for
   * clips, so subscribing costs no second rAF.
   */
  onFrame(callback: FrameCallback): () => void {
    const unsubscribe = this.#frameLoop.subscribe(callback);
    this.#frameCallbacks.add(callback);
    this.#ensureAnimationLoop();
    return () => {
      unsubscribe();
      if (!this.#frameCallbacks.delete(callback)) return;
      // The loop notices on its next frame (`shouldRun`), which is exactly one
      // frame later — no need to cancel here, and cancelling from inside a
      // callback would drop the frame in flight.
      if (!this.#shouldKeepLoopRunning()) {
        this.#stopAnimationLoop();
      }
    };
  }

  // -------------------------------------------------------------------------
  // RuntimeContract
  // -------------------------------------------------------------------------

  /**
   * Register the builder a `custom` document object names through `factory`.
   *
   * Re-registering the same name replaces it and the returned disposer restores
   * whatever was there before — hot reload keeps one table instead of leaking a
   * registration per edit. Objects already mounted are untouched; a document
   * reload (or `add`) picks the new factory up.
   */
  registerObjectFactory(name: string, factory: ObjectFactory): () => void {
    const previous = this.#objectFactories.get(name);
    this.#objectFactories.set(name, factory);
    return () => {
      // A later registration owns the slot now: leave it alone.
      if (this.#objectFactories.get(name) !== factory) return;
      if (previous === undefined) this.#objectFactories.delete(name);
      else this.#objectFactories.set(name, previous);
    };
  }

  async loadDocument(doc: SceneDocument): Promise<void> {
    this.#stopAnimationLoop();
    this.#animation.dispose();
    // Selection is document-scoped: detach before the old objects leave the
    // graph, otherwise TransformControls keeps a stale target (and warns).
    this.#detachMultiPivot();
    this.#selectedIds = [];
    this.#objects.setSelected(this.#selectedIds);
    this.#gizmo.syncSelection(null);
    this.#document = doc;
    await this.#objects.load(doc, ({ totalProgress, reason }) => {
      this.events.emit("load-progress", { totalProgress, reason });
    });
    // Fresh content: the explode baseline re-measures, the shading overlay
    // re-covers meshes that did not exist when the mode was set.
    this.#explode.reset();
    this.#display.refresh();
    this.#picker.setTargets(this.#framingRoots());
    this.#invalidateContentBounds();
    this.#syncContactShadow();
    this.#refreshCameras();
    this.#maybeAutoplay();
    // Paint the first frame synchronously before `load` resolves (unless off-screen),
    // so callers inspecting pixels or renderer stats immediately after `loadDocument()`
    // see the mounted scene rather than the previous frame.
    if (!this.#renderingPaused) this.#render(true);
    // The loop was stopped above; a host that subscribed before the document
    // existed would otherwise never get a frame again.
    if (this.#frameCallbacks.size > 0) this.#ensureAnimationLoop();
    this.events.emit("load", { sceneId: doc.sceneId });
  }

  applyTransform(id: string, t: Transform): void {
    if (!this.#objects.applyTransform(id, t)) return;
    // Moving content moves the shadowed footprint as well. The cached content
    // radius is deliberately *not* invalidated here: a gizmo drag calls this on
    // every pointermove, and a bounds walk per frame costs more than a slightly
    // stale far plane buys.
    this.#syncContactShadow();
    this.#render();
  }

  /**
   * Mount one object incrementally. Rejects when an asset cannot load — a single
   * object has no meaningful "partial success", unlike a whole document.
   */
  async addObject(dto: SceneObjectDTO): Promise<void> {
    await this.#objects.add(dto);
    // New objects must be pickable immediately, and the gizmo may target them.
    this.#picker.setTargets(this.#framingRoots());
    // New meshes need the shading overlay; the explode baseline re-checks its
    // id set on the next setFactor.
    this.#display.refresh();
    this.#invalidateContentBounds();
    this.#syncGizmo();
    this.#syncContactShadow();
    this.#refreshCameras();
    this.#maybeAutoplay();
    this.#render();
  }

  removeObject(id: string): void {
    // Detach the gizmo first: TransformControls must not keep a target that is
    // about to leave the graph.
    if (this.#selectedIds.includes(id)) {
      this.#selectedIds = this.#selectedIds.filter((selected) => selected !== id);
      this.#objects.setSelected(this.#selectedIds);
      this.#syncGizmo();
    }
    this.#animation.unregister(id);
    this.#objects.remove(id);
    this.#picker.setTargets(this.#framingRoots());
    this.#invalidateContentBounds();
    this.#syncContactShadow();
    this.#refreshCameras();
    this.#render();
  }

  reparent(id: string, parentId: string | undefined): void {
    this.#objects.reparent(id, parentId);
    this.#syncContactShadow();
    this.#render();
  }

  setMaterial(id: string, material: MaterialDTO | undefined): void {
    this.#objects.setMaterial(id, material);
    this.#render();
  }

  /**
   * Update a `custom` object's `params` in place via its factory handle's
   * optional `update(params, dto)` hook, avoiding teardown + remount.
   * Coalesces redraws through `FrameLoop`.
   */
  updateObjectParams(id: string, params: Record<string, unknown> | undefined): boolean {
    const updated = this.#objects.updateParams(id, params);
    if (!updated) return false;
    this.#invalidateContentBounds();
    this.#syncContactShadow();
    this.#render();
    return true;
  }

  select(ids: string[]): void {
    this.#selectedIds = [...ids];
    // The store decides eligibility (a selected object gets its own draw call
    // back, which the gizmo and the highlight both need).
    this.#objects.setSelected(this.#selectedIds);
    this.#syncGizmo();
    this.#render();
  }

  clearSelection(): void {
    this.#selectedIds = [];
    this.#objects.setSelected(this.#selectedIds);
    this.#syncGizmo();
    this.#render();
  }

  pick(clientX: number, clientY: number): string | null {
    return this.#picker.pick({ clientX, clientY });
  }

  flushDisposers(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#cleanupContextRecovery?.();
    this.#cleanupContextRecovery = null;
    this.#contextLost = false;
    this.#detachMultiPivot();
    this.#selectedIds = [];
    this.#document = null;
    this.#frameCallbacks.clear();
    this.#frameLoop.dispose();
    this.#animation.dispose();
    // Materials first, then positions: both restore document state, and the
    // object store below releases the meshes they would walk.
    this.#display.dispose();
    this.#explode.dispose();
    this.#gizmo.dispose();
    this.#cameraRig.dispose();
    this.#contactShadow.dispose();
    this.#objects.dispose();
    this.#batcher?.dispose();
    this.#batcher = null;
    if (this.#ownsResources) this.#resources.dispose();
    this.#picker.dispose();
    this.#lighting.dispose();
    this.#environment.dispose();
    this.overlayRoot.clear();
    this.scene.remove(this.overlayRoot);
    this.#renderLoop?.dispose();
    this.#renderLoop = null;
    this.#customRenderOnResize = null;
    this.renderer.dispose();
  }

  getViewState(): ViewState {
    const environment = this.#environment.readView();
    return {
      camera: this.#cameraRig.readView(),
      lights: this.#lighting.readView(),
      // Omitted until a document declares it, so older views round-trip unchanged.
      environment:
        this.#contactShadowView === undefined
          ? environment
          : { ...environment, contactShadow: this.#contactShadowView },
    };
  }

  /** Apply a persisted view. Never emits view-change (that is user input only, D22). */
  applyViewState(view: ViewState): void {
    this.#applyingView = true;
    try {
      this.#cameraRig.applyView(view.camera);
      // A persisted camera pose outranks an embedded one; keeping the name
      // would make the next refresh snap the view back.
      this.#cameraName = null;
      this.#savedOrbitView = null;
      this.#lighting.applyView(view.lights);
      this.#environment.applyView(view.environment);
      this.#contactShadowView = view.environment.contactShadow;
      this.#syncContactShadow();
      this.#render();
    } finally {
      this.#applyingView = false;
      // Re-seed so the next real gesture is measured against the applied view.
      this.#lastCameraSample = this.#cameraRig.readView();
    }
  }

  /**
   * Toggle high-frequency `view-changing` sampling. Enabling seeds the sampler
   * with the current camera, so hosts get the next move rather than a duplicate
   * of a view they can already read through `getViewState()`.
   */
  setLiveViewEvents(enabled: boolean): void {
    this.#liveViewEvents = enabled;
    this.#lastCameraSample = this.#cameraRig.readView();
  }

  /** Pointer policy + orbit limits (element: `disable-pan` / `disable-zoom` / `min-max-camera-orbit`). */
  setCameraControls(options: CameraControlsOptions): void {
    this.#cameraRig.applyControls(options);
  }

  /** Turntable rotation (element: `auto-rotate` / `rotation-per-second` / `auto-rotate-delay`). */
  setAutoRotate(options: AutoRotateOptions | null): void {
    // Accessibility: a spinning model is exactly what `prefers-reduced-motion`
    // asks not to do. The attribute stays readable; only the motion is dropped.
    if (options?.enabled && this.#prefersReducedMotion()) {
      this.#cameraRig.setAutoRotate(null);
      return;
    }
    this.#cameraRig.setAutoRotate(options);
  }

  /**
   * Ease the camera to a pose (model-viewer's `interpolation-decay`). The fade
   * is presentational: `view.camera` is untouched, so a viewer attribute never
   * dirties the document or fakes a user interaction.
   */
  smoothViewTo(view: ViewState["camera"], decayMs: number): void {
    // Reduced motion: land on the goal instead of animating to it.
    if (this.#prefersReducedMotion()) {
      this.#cameraRig.applyView(view);
      this.#render();
      return;
    }
    this.#cameraRig.easeTo(view, decayMs);
  }

  /**
   * `touch-action` for the canvas. Needed as a runtime call because the orbit
   * addon writes `none` onto the canvas when it connects — the viewer has to be
   * able to re-assert its value after that.
   */
  setTouchAction(value: string): void {
    this.#cameraRig.setTouchAction(value);
  }

  /** Land on the last eased goal now (model-viewer `jumpCameraToGoal()`). */
  jumpCameraToGoal(): void {
    this.#cameraRig.finishEase();
  }

  /**
   * Roll the turntable's yaw back to zero (model-viewer
   * `resetTurntableRotation()`). The camera the user dragged to is untouched.
   */
  resetTurntableRotation(theta?: number): void {
    this.#cameraRig.resetTurntableRotation(theta);
  }

  /**
   * Transport policy. Autoplay is applied to content that is already mounted,
   * so a host that sets it before `loadDocument` still gets playback.
   */
  setAnimationOptions(options: AnimationOptions): void {
    this.#animationOptions = { ...this.#animationOptions, ...options };
    this.#animation.setOptions({
      ...(options.crossfadeSeconds === undefined
        ? {}
        : { crossfadeSeconds: options.crossfadeSeconds }),
      ...(options.pauseAtEnd === undefined ? {} : { pauseAtEnd: options.pauseAtEnd }),
    });
    this.#maybeAutoplay();
  }

  /**
   * Fit the camera to the current content bounds. Used by the preview path
   * (`<scene-editor src>`) and exposed as a "reset view" action. Never touches
   * the document, so it does not mark the scene dirty.
   *
   * Framing mirrors model-viewer's default orbit (`0deg 75deg 105%`): front
   * view, 15° above the horizon. `phi = 75°` is measured from +Y, hence the 15°
   * elevation here. The fit uses the content's bounding sphere and the
   * *narrower* axis, so portrait viewports never clip.
   *
   * `padding` is calibrated against model-viewer's rendered size rather than
   * against the literal 105%: their percentage multiplies their own (tighter)
   * radius metric, and fitting our sphere at 105% left every model ~25-30%
   * smaller than the reference.
   */
  autoFrame(padding = 0.85): void {
    const box = this.#objects.bounds();
    if (box.isEmpty() && this.overlayRoot.children.length > 0) {
      box.expandByObject(this.overlayRoot);
    }
    if (box.isEmpty()) return;

    const center = box.getCenter(new THREE.Vector3());
    // Bounding-sphere radius of the content box. Measured over the whole pose, so
    // it stays put while an animation plays (a per-mesh sphere does not).
    const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.0001);

    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(this.camera.aspect, 0.0001));
    const fitFov = Math.max(Math.min(vFov, hFov), 0.0001);
    const distance = (radius / Math.sin(fitFov / 2)) * Math.max(padding, 0.1);

    // 15° above the horizon: +Z front / +Y up in Y-up; -Y front / +Z up in Z-up.
    const elevation = THREE.MathUtils.degToRad(15);
    const direction =
      this.#upAxis === "z"
        ? new THREE.Vector3(0, -Math.cos(elevation), Math.sin(elevation))
        : new THREE.Vector3(0, Math.sin(elevation), Math.cos(elevation));
    this.#cameraRig.cancelEase();
    this.camera.position.copy(center).addScaledVector(direction, distance);
    this.camera.lookAt(center);
    // Target first: the clip planes are derived from the camera→target distance.
    this.#cameraRig.setTarget([center.x, center.y, center.z]);
    this.camera.updateProjectionMatrix();
    this.#applyClipPlanes();
    this.#render();
  }

  /**
   * Viewer framing, ported from model-viewer's `updateFraming()` so the two
   * viewers put the same model at the same size:
   *
   * 1. `framedFov` = 30° — constant, in portrait too (v4 widens the *rendered*
   *    FOV for a narrow pane, it does not raise the framing FOV).
   * 2. `distance = radius / sin(framedFov / 2)`, where `radius` is measured to
   *    the farthest **vertex** around the target centre — not to a box corner.
   * 3. A wide model is *not* pushed back; the vertical FOV is widened instead
   *    (`idealAspect`), which is what keeps vertical fill identical across
   *    models of different proportions.
   * 4. The orbit distance is 105% of that (`camera-orbit` radius `auto`).
   *
   * Only the direction is ours: `theta = 0°, phi = 75°` → straight ahead, 15°
   * above the horizon.
   */
  frameViewer(): void {
    const centre = this.#objects.bounds();
    if (centre.isEmpty()) return;
    const center = centre.getCenter(new THREE.Vector3());
    const metrics = measureFraming(this.#framingRoots(), center, this.#upAxis);

    const halfFov = THREE.MathUtils.degToRad(VIEWER_FRAMED_FOV) / 2;
    const distance = (metrics?.radius ?? this.#sphereRadius(center)) / Math.sin(halfFov);
    const idealAspect = (metrics?.horizontalTanAt(distance) ?? 0) / Math.tan(halfFov);
    const vertical = Math.tan(halfFov) * Math.max(1, idealAspect / Math.max(this.camera.aspect, 1e-4));
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(vertical));

    const orbit = distance * VIEWER_RADIUS_RATIO;
    // 15° above the horizon: +Z front / +Y up in Y-up; -Y front / +Z up in Z-up.
    const elevation = THREE.MathUtils.degToRad(15);
    const direction =
      this.#upAxis === "z"
        ? new THREE.Vector3(0, -Math.cos(elevation), Math.sin(elevation))
        : new THREE.Vector3(0, Math.sin(elevation), Math.cos(elevation));
    this.#cameraRig.cancelEase();
    this.camera.position.copy(center).addScaledVector(direction, orbit);
    this.camera.lookAt(center);
    this.#cameraRig.setTarget([center.x, center.y, center.z]);
    this.camera.updateProjectionMatrix();
    this.#applyClipPlanes();
    this.#render();
  }

  // -------------------------------------------------------------------------
  // Viewer-side extras (model-viewer parity)
  // -------------------------------------------------------------------------

  /** World-space size of everything mounted; zeros when nothing is loaded. */
  dimensions(): { width: number; height: number; depth: number } {
    const bounds = this.#objects.bounds();
    if (bounds.isEmpty()) return { width: 0, height: 0, depth: 0 };
    const size = bounds.getSize(new THREE.Vector3());
    return { width: size.x, height: size.y, depth: size.z };
  }

  /**
   * Project a world point into **canvas-local CSS pixels** — what hotspot slots
   * need to stay glued to the model while the camera moves.
   */
  projectPoint(
    point: readonly [number, number, number],
  ): { x: number; y: number; z: number; visible: boolean } {
    return this.#projectToCanvas(point);
  }

  /**
   * The projection above plus model-viewer's facing test, so `data-normal` can
   * dim a hotspot once the surface it sits on turns away from the camera.
   *
   * The reference does `(camera − anchor) · normal < 0` on the **signed** dot,
   * without normalising either vector: length does not change the sign, and a
   * zero-length normal therefore counts as facing (a hotspot with no meaningful
   * normal stays visible rather than disappearing).
   */
  projectHotspot(
    point: readonly [number, number, number],
    normal: readonly [number, number, number],
  ): { x: number; y: number; z: number; visible: boolean; facingCamera: boolean } {
    const projected = this.#projectToCanvas(point);
    const dot =
      (this.camera.position.x - point[0]) * normal[0] +
      (this.camera.position.y - point[1]) * normal[1] +
      (this.camera.position.z - point[2]) * normal[2];
    return { ...projected, facingCamera: dot >= 0 };
  }

  #projectToCanvas(
    point: readonly [number, number, number],
  ): { x: number; y: number; z: number; visible: boolean } {
    let width = this.#canvasWidth;
    let height = this.#canvasHeight;
    if (width <= 0 || height <= 0) {
      const rect = this.#canvas.getBoundingClientRect?.();
      width = rect?.width || this.#canvas.clientWidth || 1;
      height = rect?.height || this.#canvas.clientHeight || 1;
    }

    const projected = this.#scratchProject.set(point[0], point[1], point[2]).project(this.camera);
    return {
      x: (projected.x * 0.5 + 0.5) * width,
      y: (-projected.y * 0.5 + 0.5) * height,
      z: projected.z,
      // Behind the camera or outside the depth range → the anchor is not visible.
      visible: projected.z >= -1 && projected.z <= 1 && projected.z < 1,
    };
  }

  /** World-space hit point + surface normal under a client coordinate. */
  positionAndNormalFromPoint(
    clientX: number,
    clientY: number,
  ): { position: [number, number, number]; normal: [number, number, number] } | null {
    const detail = this.#picker.pickDetail({ clientX, clientY });
    if (!detail) return null;
    return {
      position: [...detail.position] as [number, number, number],
      normal: [...detail.normal] as [number, number, number],
    };
  }

  /**
   * Render, then read the drawing buffer in the same task. No
   * `preserveDrawingBuffer` tax on every frame — the render happens right
   * before the read, which is exactly when the buffer still holds the frame.
   */
  toDataURL(type = "image/png", quality?: number): string {
    // A capture is a caller-driven frame: it must ignore the pause.
    this.#render(true);
    return this.#canvas.toDataURL(type, quality);
  }

  /** Async sibling of {@link toDataURL}. */
  toBlob(type = "image/png", quality?: number): Promise<Blob | null> {
    this.#render(true);
    return new Promise<Blob | null>((resolve) => {
      this.#canvas.toBlob((blob) => resolve(blob), type, quality);
    });
  }

  /** True while `exportScene()` or `exportDocument()` is in flight. */
  get exporting(): boolean {
    return this.#exporting;
  }

  /**
   * Export the **document** objects (not the viewport helpers) as GLB or
   * `.gltf` JSON. Roots are passed as-is: their live transforms already mirror
   * the document, while the grid/gizmo/contact plane never lived in the store.
   *
   * Batched objects export as themselves: the batch only replaces *drawing*, the
   * proxy mesh that the exporter walks is still there, visible and complete.
   */
  async exportScene(options: { binary?: boolean } = {}): Promise<ArrayBuffer | string> {
    return this.#withExportLock(async () => {
      const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
      const roots = this.#objects.list();
      const exporter = new GLTFExporter();
      const result = await new Promise<unknown>((resolve, reject) => {
        exporter.parse(
          roots,
          (output) => resolve(output),
          (error) => reject(error),
          { binary: options.binary ?? true },
        );
      });
      return result instanceof ArrayBuffer ? result : JSON.stringify(result, null, 2);
    });
  }

  /**
   * Export a document (not the viewport) as a Blob.
   *
   * `exportScene()` above walks the live roots, which is right for "what I am
   * looking at" and wrong for "what I saved": preview offsets and display-mode
   * materials live on those same objects. This one re-applies the stored
   * transforms and original (pre-display-mode) materials onto clones
   * (`createDocumentGroup`) before serializing.
   */
  async exportDocument(
    doc: SceneDocument,
    options: { format?: "glb" | "gltf" | "obj" } = {},
  ): Promise<Blob> {
    return this.#withExportLock(() =>
      exportDocumentBlob(
        doc,
        {
          getObjectById: (id) => this.getObjectById(id),
          getOriginalMaterial: (mesh) => this.#display.originalMaterial(mesh),
        },
        options.format ?? "glb",
      ),
    );
  }

  async #withExportLock<T>(work: () => Promise<T>): Promise<T> {
    if (this.#exporting) {
      throw new SceneEditorError(SceneErrorCode.Lifecycle, "Export is already in progress");
    }
    this.#exporting = true;
    this.#gizmo.setEnabled(false);
    this.#cameraRig.setEnabled(false);
    const wasPlaying = this.#animation.playing;
    if (wasPlaying) this.#animation.pause();
    try {
      return await work();
    } finally {
      this.#exporting = false;
      this.#gizmo.setEnabled(true);
      this.#cameraRig.setEnabled(true);
      if (wasPlaying && !this.#disposed) {
        this.#animation.resume();
        this.#ensureAnimationLoop();
      }
    }
  }

  /** Swap the built-in studio IBL (model-viewer `environment-image` parity). */
  setEnvironmentPreset(preset: EnvironmentPreset): void {
    if (preset !== "room" && preset !== "neutral" && preset !== "legacy") return;
    this.#environment.setPreset(preset);
    // The shadow direction is derived from the studio's key light.
    this.#syncContactShadow();
    this.#render();
  }

  /**
   * `environment-image` as a file URL: reflections only. Bypasses the asset
   * resolver — the attribute holds the path, not a document asset id.
   */
  setEnvironmentImage(url: string | null): void {
    this.#environment.setHdrUrl(url);
  }

  /**
   * `skybox-image`: the visible backdrop, and the light probe too when
   * `asEnvironment` (no explicit `environment-image`) — one download, two uses.
   */
  setSkyboxImage(url: string | null, options: { asEnvironment: boolean }): void {
    this.#environment.setSkyboxUrl(url, options.asEnvironment);
  }

  /** Display transfer function; presentation-only, never persisted. */
  setToneMapping(mode: ToneMappingMode): void {
    if (!(mode in TONE_MAPPINGS)) return;
    this.#toneMapping = mode;
    this.#applyToneMapping();
    this.#render();
  }

  /** Exposure multiplier; ignores non-finite values. */
  setExposure(value: number): void {
    if (!Number.isFinite(value)) return;
    this.#exposure = Math.max(0, value);
    this.#applyExposure();
    this.#render();
  }

  /**
   * Viewport shading (`display-mode`). Covers batched instances: the chunks
   * share one override material per mode, so 5 000 objects flip in one write.
   */
  setDisplayMode(mode: DisplayModeId): void {
    // `#display.setMode()` invokes `onInvalidate()` -> `#render()` when it changes.
    this.#display.setMode(mode);
  }

  get displayMode(): DisplayModeId {
    return this.#display.mode;
  }

  /** Component explode (0..1); a preview — the document is never written. */
  setExplode(factor: number): void {
    this.#explode.setFactor(factor);
    // Content moved: the contact-shadow footprint and the clip radius follow.
    this.#syncContactShadow();
    this.#render();
  }

  get explode(): number {
    return this.#explode.factor;
  }

  // -------------------------------------------------------------------------
  // Selection / transform tool
  // -------------------------------------------------------------------------

  get selectedIds(): readonly string[] {
    return this.#selectedIds;
  }

  get transformMode(): TransformMode {
    return this.#transformMode;
  }

  get transformSpace(): TransformSpace {
    return this.#transformSpace;
  }

  /** Whether authoring chrome (the gizmo) is mounted. */
  get interactive(): boolean {
    return this.#interactive;
  }

  /**
   * Mount or unmount the gizmo. A viewer turns authoring chrome off: orbit and
   * zoom stay, selection axes and drag handles do not exist. Re-enabling
   * re-mounts through the same factory the constructor used.
   */
  setInteractive(interactive: boolean): void {
    if (interactive === this.#interactive) return;
    this.#interactive = interactive;
    if (!interactive) {
      // Detach first: TransformControls must not keep a target that is about to
      // lose its helper (it warns and keeps mutating it otherwise).
      this.#detachMultiPivot();
      this.#selectedIds = [];
      this.#objects.setSelected(this.#selectedIds);
      this.#gizmo.syncSelection(null);
      this.#gizmo.dispose();
      // A viewer must not leave `controlsReady` pending forever.
      this.#resolveControlsReady();
      this.#render();
      return;
    }
    this.#mountGizmo();
  }

  /**
   * Live shared-resource counters for the mounted content.
   *
   * Placeholders and primitives draw from one reference-counted pool, so a
   * document of 5 000 identical boxes reports one geometry and one material.
   * Diagnostic surface: it exposes how well a document dedupes, and gives tests
   * a deterministic number to assert (heap size does not).
   */
  get resourceStats(): SharedResourceStats {
    return this.#objects.resources();
  }

  /**
   * Draw-call batching on/off (the element's `instancing` attribute).
   *
   * Unlike `instancing: false` at construction this is live: every mounted
   * object is re-evaluated, so the scene flips between "one draw call per
   * repeated primitive" and "one draw call per object" without a reload. Both
   * directions are visual no-ops — same objects, same materials, same picking.
   */
  setInstancing(enabled: boolean): void {
    if ((this.#batcher !== null) === enabled) return;
    if (enabled) {
      const rig = createInstancingRig({ scene: this.scene });
      this.#batcher = rig;
      this.#objects.setBatcher(rig);
    } else {
      // Order matters: `setBatcher(null)` releases every member (default layer
      // back), which is what lets `dispose()` find an already-empty rig.
      this.#objects.setBatcher(null);
      this.#batcher?.dispose();
      this.#batcher = null;
    }
    // Chunks were rebuilt from the (possibly overridden) proxy materials, but
    // the rig owns the overlay either way — re-cover them.
    this.#display.refresh();
    this.#render();
  }

  /**
   * Switch the gizmo tool. Safe before the addon finishes loading: the mode is
   * remembered and applied when TransformControls mounts.
   */
  setTransformMode(mode: TransformMode): void {
    this.#transformMode = mode;
    this.#gizmo.setMode(mode);
    this.#render();
  }

  /** Switch gizmo coordinate space (`"world"` or `"local"`). */
  setTransformSpace(space: TransformSpace): void {
    this.#transformSpace = space;
    this.#gizmo.setSpace(space);
    this.#render();
  }

  /** Current gizmo snap increments (`null`/omitted = disabled). */
  get transformSnap(): TransformSnap {
    return this.#gizmo.snap;
  }

  /** Set gizmo snap increments (`null` disables snapping for that axis). */
  setTransformSnap(snap: TransformSnap): void {
    this.#gizmo.setSnap(snap);
    this.#render();
  }

  /** Current gizmo axis visibility flags (`{ x: true, y: true, z: true }` by default). */
  get transformAxes(): Readonly<Required<TransformAxes>> {
    return this.#gizmo.axes;
  }

  /** Constrain which axes the transform gizmo exposes (e.g. `{ x: false, y: false, z: true }`). */
  setTransformAxes(axes: TransformAxes): void {
    this.#gizmo.setAxes(axes);
    this.#render();
  }

  /** `true` while the user is actively dragging the transform gizmo. */
  get isGizmoDragging(): boolean {
    return this.#gizmoDragging;
  }

  getObjectById(id: string): THREE.Object3D | undefined {
    return this.#objects.get(id);
  }

  // -------------------------------------------------------------------------
  // Material variants (`KHR_materials_variants`, model-viewer's `variant-name`)
  // -------------------------------------------------------------------------

  /** Variant names declared by the mounted assets, in document order. */
  get variants(): string[] {
    return this.#objects.variants();
  }

  /** Currently applied variant; `null` = each asset's own materials. */
  get variantName(): string | null {
    return this.#objects.variantName;
  }

  /**
   * Switch every mounted asset to `name` (`null` restores the defaults).
   * Returns whether any mounted asset declares it — unknown names are remembered
   * anyway, so a variant set before the asset finishes loading still applies.
   *
   * Rendering is on demand, so the swap has to ask for a frame: without this the
   * canvas keeps the *previous* variant's pixels until the camera next moves,
   * which reads as "the switch did nothing" and makes a quick A→B→C sequence
   * show whichever pick happened to be painted last.
   */
  setVariant(name: string | null): boolean {
    const previous = this.#objects.variantName;
    const known = this.#objects.setVariant(name);
    if (known || previous !== null) this.#render();
    return known;
  }

  // -------------------------------------------------------------------------
  // Embedded cameras (glTF `node.camera`)
  // -------------------------------------------------------------------------

  /** Camera names declared by the mounted asset(s), in traversal order. */
  get cameras(): string[] {
    return this.#cameras.map((entry) => entry.name);
  }

  /** Active embedded camera; `null` = the document/orbit view. */
  get cameraName(): string | null {
    return this.#cameraName;
  }

  /**
   * Look through a camera authored inside the asset, or `null` to go back to the
   * orbit view that was active before. A name that is not loaded yet is
   * remembered and applied when the content arrives — the same contract as
   * `setVariant`.
   *
   * Only the pose and FOV are borrowed: the runtime keeps its own perspective
   * camera (and its orbit controls), so the user can still drag away from an
   * authored view instead of being locked to it.
   */
  setCameraByName(name: string | null): boolean {
    if (name === null) {
      this.#pendingCameraName = null;
      if (this.#cameraName === null) return false;
      this.#cameraName = null;
      const saved = this.#savedOrbitView;
      this.#savedOrbitView = null;
      if (saved) this.#cameraRig.applyView(saved);
      this.#render();
      return true;
    }

    const found = this.#cameras.find((entry) => entry.name === name);
    if (!found) {
      this.#pendingCameraName = name;
      return false;
    }
    this.#pendingCameraName = null;
    if (this.#cameraName === null) this.#savedOrbitView = this.#cameraRig.readView();

    this.#cameraRig.cancelEase();
    found.camera.updateWorldMatrix(true, false);
    this.camera.position.copy(found.camera.getWorldPosition(new THREE.Vector3()));
    this.camera.quaternion.copy(found.camera.getWorldQuaternion(new THREE.Quaternion()));
    // An orthographic glTF camera keeps the current FOV: the runtime has no
    // ortho projection to hand its frustum to.
    const fov = (found.camera as THREE.PerspectiveCamera).fov;
    if (Number.isFinite(fov) && fov > 0) this.camera.fov = fov;
    this.camera.updateProjectionMatrix();

    const bounds = this.#objects.bounds();
    const centre = bounds.isEmpty()
      ? new THREE.Vector3()
      : bounds.getCenter(new THREE.Vector3());
    const target = orbitTargetFor(found.camera, centre);
    this.#cameraRig.setTarget([target.x, target.y, target.z]);
    this.#cameraName = name;
    this.#render();
    return true;
  }

  // -------------------------------------------------------------------------
  // Morph targets (editor surface; glTF has no viewer-level control for them)
  // -------------------------------------------------------------------------

  /** Every morph channel on the mounted content, with its current weight. */
  get morphTargets(): MorphTargetInfo[] {
    return this.#morph.list();
  }

  /**
   * Set one morph weight (clamped to 0..1). Returns `false` when the mesh,
   * target or object is gone, and when the playing clip drives that channel —
   * the mixer would overwrite the value on the next frame.
   */
  setMorphInfluence(
    objectId: string,
    meshIndex: number,
    targetIndex: number,
    value: number,
  ): boolean {
    const applied = this.#morph.setInfluence(objectId, meshIndex, targetIndex, value);
    if (applied) this.#render();
    return applied;
  }

  // -------------------------------------------------------------------------
  // Animation (reference: clip list + transport)
  // -------------------------------------------------------------------------

  /** Clips discovered on mounted assets, in document order. */
  get animations(): AnimationClipInfo[] {
    return this.#animation.list();
  }

  get animationPlaying(): boolean {
    return this.#animation.playing;
  }

  get animationSpeed(): number {
    return this.#animation.speed;
  }

  /** Playhead of the active clip (seconds). */
  get animationTime(): number {
    return this.#animation.time;
  }

  get animationDuration(): number {
    return this.#animation.duration;
  }

  /** Play a clip; `null` objectId picks the first object that has clips. */
  playAnimation(objectId: string | null = null, index = 0): boolean {
    const started = this.#animation.play(objectId, index);
    if (started) this.#ensureAnimationLoop();
    return started;
  }

  /**
   * Play several clips of one object at once, weighted.
   *
   * Clips share the object's mixer, so this is a true blend (a walk cycle plus
   * an upper-body gesture), not a crossfade. Weights are normalized across the
   * call; `[{ index: 0, weight: 1 }, { index: 1, weight: 1 }]` is 50/50. A
   * single layer is exactly `playAnimation`.
   */
  playAnimationBlend(
    layers: readonly AnimationBlendLayer[],
    objectId: string | null = null,
  ): boolean {
    const started = this.#animation.playBlend(objectId, layers);
    if (started) this.#ensureAnimationLoop();
    return started;
  }

  /** Layers currently playing, heaviest first; empty when nothing is active. */
  get animationBlend(): readonly AnimationBlendLayer[] {
    return this.#animation.blend.map(({ index, weight, timeScale }) => ({
      index,
      weight,
      timeScale,
    }));
  }

  /**
   * Play by clip name — `animation-name` / `animationName` semantics. Names are
   * matched case-insensitively across objects, first hit wins.
   */
  playAnimationByName(name: string): boolean {
    const started = this.#animation.playByName(name);
    if (started) this.#ensureAnimationLoop();
    return started;
  }

  pauseAnimations(): void {
    this.#animation.pause();
    // Host `onFrame` subscribers and active camera easing/damping share `#frameLoop`;
    // only stop the loop when nothing else needs ticks.
    if (!this.#shouldKeepLoopRunning()) this.#stopAnimationLoop();
    this.#render();
  }

  /** Continue a paused clip (no rewind). Returns false if nothing is loaded. */
  resumeAnimations(): boolean {
    const resumed = this.#animation.resume();
    if (resumed) this.#ensureAnimationLoop();
    return resumed;
  }

  setAnimationSpeed(speed: number): void {
    this.#animation.setSpeed(speed);
    if (this.#animation.playing) this.#ensureAnimationLoop();
  }

  /** Scrub the active clip (seconds). */
  setAnimationTime(seconds: number): void {
    this.#animation.setTime(seconds);
    this.#contactShadow.invalidate();
    this.#render();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  #initControls(options: ThreeRuntimeOptions): void {
    const dom = (this.renderer as { domElement?: HTMLElement }).domElement ?? this.#canvas;

    try {
      if (options.orbitControlsFactory) {
        this.#cameraRig.mount(options.orbitControlsFactory(this.camera, dom));
      } else {
        // Lazy import keeps unit tests (no WebGL) free of examples/jsm side effects.
        void this.#cameraRig.mountDefault();
      }
    } catch {
      // optional addon unavailable — a controls-less runtime still works
    }

    // A viewer never creates the gizmo: no selection axes means no addon load.
    if (this.#interactive) this.#mountGizmo();
    else this.#resolveControlsReady();
  }

  /** Mount TransformControls through the injected factory, or lazily import it. */
  #mountGizmo(): void {
    const dom = (this.renderer as { domElement?: HTMLElement }).domElement ?? this.#canvas;
    if (this.#gizmoFactory) {
      this.#gizmo.mount(this.#gizmoFactory(this.camera, dom));
      this.#syncGizmo();
      this.#render();
      this.#resolveControlsReady();
      return;
    }
    void this.#gizmo.mountDefault().then(() => {
      this.#syncGizmo();
      this.#render();
      this.#resolveControlsReady();
    });
  }

  #selectedObject(): THREE.Object3D | null {
    if (this.#selectedIds.length === 0) {
      this.#detachMultiPivot();
      return null;
    }
    if (this.#selectedIds.length === 1) {
      this.#detachMultiPivot();
      const id = this.#selectedIds[0];
      return id ? (this.#objects.get(id) ?? null) : null;
    }
    // Multi-select: attach gizmo to a shared centroid pivot.
    const worldPos = new THREE.Vector3();
    const centroid = new THREE.Vector3();
    let count = 0;
    for (const id of this.#selectedIds) {
      const obj = this.#objects.get(id);
      if (!obj) continue;
      obj.updateWorldMatrix(true, false);
      worldPos.setFromMatrixPosition(obj.matrixWorld);
      centroid.add(worldPos);
      count++;
    }
    if (count === 0) {
      this.#detachMultiPivot();
      return null;
    }
    centroid.divideScalar(count);
    const pivot = (this.#multiPivot ??= new THREE.Group());
    pivot.name = "__multi-select-pivot";
    pivot.position.copy(centroid);
    pivot.rotation.set(0, 0, 0);
    pivot.scale.set(1, 1, 1);
    pivot.updateMatrixWorld(true);
    if (pivot.parent !== this.scene) this.scene.add(pivot);
    return pivot;
  }

  #detachMultiPivot(): void {
    this.#multiDrag = null;
    if (this.#multiPivot && this.#multiPivot.parent) {
      this.#multiPivot.parent.remove(this.#multiPivot);
    }
  }

  #snapshotObjectTransform(obj: THREE.Object3D): Transform {
    const clean = (v: number): number => (Object.is(v, -0) ? 0 : v);
    return {
      position: [clean(obj.position.x), clean(obj.position.y), clean(obj.position.z)],
      rotation: [clean(obj.rotation.x), clean(obj.rotation.y), clean(obj.rotation.z)],
      scale: [clean(obj.scale.x), clean(obj.scale.y), clean(obj.scale.z)],
    };
  }

  #onGizmoDragStart(): void {
    this.#gizmoDragging = true;
    this.events.emit("gizmo-drag-start", { ids: [...this.#selectedIds] });
    if (this.#selectedIds.length <= 1 || !this.#multiPivot) {
      this.#multiDrag = null;
      return;
    }
    this.#multiPivot.updateMatrixWorld(true);
    const pivotInitialInverse = this.#multiPivot.matrixWorld.clone().invert();
    const entries: Array<{
      id: string;
      object: THREE.Object3D;
      from: Transform;
      initialWorldMatrix: THREE.Matrix4;
      parentInverseWorldMatrix: THREE.Matrix4;
    }> = [];
    for (const id of this.#selectedIds) {
      const obj = this.#objects.get(id);
      if (!obj) continue;
      obj.updateWorldMatrix(true, false);
      const parentInverseWorldMatrix = obj.parent
        ? obj.parent.matrixWorld.clone().invert()
        : new THREE.Matrix4();
      entries.push({
        id,
        object: obj,
        from: this.#snapshotObjectTransform(obj),
        initialWorldMatrix: obj.matrixWorld.clone(),
        parentInverseWorldMatrix,
      });
    }
    this.#multiDrag = { pivotInitialInverse, entries };
  }

  #onGizmoDragChange(): void {
    if (!this.#multiDrag || !this.#multiPivot) {
      // Single-select drag: mark batched descendants dirty, refresh shadow, and repaint.
      const id = this.#selectedIds[0];
      const obj = id ? this.#objects.get(id) : undefined;
      if (obj) this.#batcher?.markDirty(obj);
      this.#syncContactShadow();
      this.#render();
      return;
    }
    this.#multiPivot.updateMatrixWorld(true);
    this.#scratchDragDelta.multiplyMatrices(
      this.#multiPivot.matrixWorld,
      this.#multiDrag.pivotInitialInverse,
    );

    for (const entry of this.#multiDrag.entries) {
      this.#scratchDragWorld.multiplyMatrices(this.#scratchDragDelta, entry.initialWorldMatrix);
      this.#scratchDragLocal.multiplyMatrices(
        entry.parentInverseWorldMatrix,
        this.#scratchDragWorld,
      );
      this.#scratchDragLocal.decompose(
        this.#scratchDragPos,
        this.#scratchDragQuat,
        this.#scratchDragScale,
      );
      entry.object.position.copy(this.#scratchDragPos);
      entry.object.rotation.setFromQuaternion(this.#scratchDragQuat, entry.object.rotation.order);
      entry.object.scale.copy(this.#scratchDragScale);
      entry.object.updateMatrixWorld(true);
      this.#batcher?.markDirty(entry.object);
    }
    this.#syncContactShadow();
    this.#render();
  }

  #onGizmoDragEnd(): void {
    if (!this.#gizmoDragging) return;
    this.#gizmoDragging = false;
    this.events.emit("gizmo-drag-end", { ids: [...this.#selectedIds] });
  }

  #onGizmoCommit(payload: { from: Transform; to: Transform }): void {
    if (this.#multiDrag) {
      this.#onGizmoDragChange();
      const transforms = this.#multiDrag.entries.map((entry) => ({
        id: entry.id,
        from: entry.from,
        to: this.#snapshotObjectTransform(entry.object),
      }));
      this.#multiDrag = null;
      if (transforms.length > 0) {
        this.events.emit("batch-transform-commit", { transforms });
      }
      return;
    }
    const id = this.#selectedIds[0];
    if (!id) return;
    this.events.emit("transform-commit", { id, from: payload.from, to: payload.to });
  }

  #syncGizmo(): void {
    // A viewer has no gizmo: attaching would re-create the helper after dispose.
    if (!this.#interactive) return;
    this.#gizmo.syncSelection(this.#selectedObject());
  }

  /**
   * Re-derive the camera clip planes from the live camera distance and the
   * content radius.
   *
   * A fixed `near/far` pair cannot serve both ends of the scale this runtime
   * sees: a millimetre CAD assembly (radius ~10³) is clipped by `far = 1000`,
   * and a kilometre terrain (radius ~10⁵) sits far outside it. Scaling with the
   * camera distance keeps the ratio (and so the depth precision) bounded while
   * every zoom level stays visible.
   */
  #applyClipPlanes(): void {
    if (!this.#autoClipPlanes) return;
    const distance = Math.max(this.camera.position.distanceTo(this.#cameraRig.target), 1e-6);
    const radius = this.#contentRadiusValue();
    const near = Math.max(distance * 5e-4, radius * 1e-4, 1e-6);
    // 50x the camera distance covers content behind the target; the radius term
    // keeps large models whole when the camera is inside their bounds.
    const far = Math.max(distance * 50, radius * 50, near * 10);
    if (near === this.camera.near && far === this.camera.far) return;
    this.camera.near = near;
    this.camera.far = far;
    this.camera.updateProjectionMatrix();
  }

  /** Cached half-diagonal of the content + overlay box; `0` when empty. */
  #contentRadiusValue(): number {
    if (this.#contentRadius === null) {
      const box = this.#objects.bounds();
      if (this.overlayRoot.children.length > 0) {
        box.expandByObject(this.overlayRoot);
      }
      this.#contentRadius = box.isEmpty() ? 0 : box.getSize(new THREE.Vector3()).length() / 2;
    }
    return this.#contentRadius;
  }

  /** Graph edits and transforms invalidate the cached radius. */
  #invalidateContentBounds(): void {
    this.#contentRadius = null;
  }

  /**
   * `prefers-reduced-motion: reduce`. Read per call rather than cached: the OS
   * setting changes without a reload, and the check is a media-query hit.
   */
  #prefersReducedMotion(): boolean {
    if (typeof matchMedia !== "function") return false;
    try {
      return matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      return false;
    }
  }

  /** Re-fit the catch plane to the current content (mount / transform / view). */
  #syncContactShadow(): void {
    // Skip the O(N) scene AABB walk when contact shadows are disabled.
    if (this.#contactShadowView?.enabled !== true) {
      this.#contactShadow.applyView(this.#contactShadowView, this.#emptyBox);
      return;
    }
    this.#contactShadow.applyView(this.#contactShadowView, this.#objects.bounds());
  }

  /** Re-scan the content for authored cameras; settle a name set before load. */
  #refreshCameras(): void {
    this.#cameras = collectEmbeddedCameras(this.#framingRoots());
    const names = new Set(this.#cameras.map((entry) => entry.name));
    if (this.#pendingCameraName !== null && names.has(this.#pendingCameraName)) {
      this.setCameraByName(this.#pendingCameraName);
      return;
    }
    // The asset that carried the active camera is gone: fall back to the orbit
    // view rather than leaving the camera pointed through empty space.
    if (this.#cameraName !== null && !names.has(this.#cameraName)) {
      this.setCameraByName(null);
    }
  }

  /**
   * Content roots for vertex measurement — the document's mounted objects only,
   * never the rig's own scene furniture (shadow catcher, environment panels).
   */
  #framingRoots(): THREE.Object3D[] {
    return this.#objects.list().filter((object) => object.parent === this.scene);
  }

  /** Box-corner radius: only a fallback for content without readable vertices. */
  #sphereRadius(center: THREE.Vector3): number {
    const box = this.#objects.bounds();
    if (box.isEmpty()) return 1;
    return Math.max(box.max.distanceTo(center), box.min.distanceTo(center), 0.0001);
  }

  #emitViewChange(): void {
    if (this.#applyingView) return;
    this.events.emit("view-change", { view: this.getViewState() });
  }

  /**
   * Sample the camera at render time; cheap enough for every damped frame.
   * `camera-change` is always reported (auto-rotate has no gesture to hang an
   * event on); the full `view-changing` payload stays opt-in.
   */
  #emitViewChanging(): void {
    if (this.#applyingView) return;
    const camera = this.#cameraRig.readView();
    const previous = this.#lastCameraSample;
    if (previous !== null && sameCameraView(previous, camera)) return;
    this.#lastCameraSample = camera;
    this.events.emit("camera-change", camera);
    if (this.#liveViewEvents) this.events.emit("view-changing", { view: this.getViewState() });
  }

  /** Start playback when the host asked for it and content brought clips along. */
  #maybeAutoplay(): void {
    if (this.#animationOptions.autoplay !== true) return;
    const name = this.#animationOptions.clipName;
    const started =
      typeof name === "string" && name.length > 0
        ? this.#animation.playByName(name)
        : this.#animation.play(null, 0);
    if (started) this.#ensureAnimationLoop();
  }

  /** Stubs without GPU display settings silently skip this. */
  #applyToneMapping(): void {
    if (this.renderer.toneMapping !== undefined) {
      this.renderer.toneMapping = TONE_MAPPINGS[this.#toneMapping];
    }
  }

  /** Split from tone mapping so `setExposure` never overwrites the transfer. */
  #applyExposure(): void {
    if (this.renderer.toneMappingExposure !== undefined && this.#exposure !== null) {
      this.renderer.toneMappingExposure = this.#exposure;
    }
  }

  #wireContextRecovery(): void {
    const target = ((this.renderer as { domElement?: EventTarget }).domElement ??
      this.#canvas) as Partial<EventTarget> | undefined;
    if (
      !target ||
      typeof target.addEventListener !== "function" ||
      typeof target.removeEventListener !== "function"
    ) {
      return;
    }

    const onContextLost = (event: Event): void => {
      event.preventDefault?.();
      if (this.#disposed || this.#contextLost) return;
      this.#contextLost = true;
      this.#cameraRig.setActive(false);
      this.#stopAnimationLoop();
      const reason = "WebGL context lost; rendering paused until context is restored";
      this.events.emit("context-lost", { reason });
      this.events.emit("error", {
        code: SceneErrorCode.RenderInitFailed,
        message: reason,
      });
    };

    const onContextRestored = (): void => {
      if (this.#disposed) return;
      this.#contextLost = false;
      this.#applyToneMapping();
      this.#applyExposure();
      this.#environment.rebuildAfterContextRestore();
      this.#contactShadow.invalidate();
      this.#batcher?.sync();
      if (!this.#renderingPaused) {
        this.#cameraRig.setActive(true);
        this.#render(true);
        if (this.#shouldKeepLoopRunning()) {
          this.#ensureAnimationLoop();
        }
      }
      this.events.emit("context-restored", {});
    };

    target.addEventListener("webglcontextlost", onContextLost);
    target.addEventListener("webglcontextrestored", onContextRestored);
    this.#cleanupContextRecovery = () => {
      target.removeEventListener?.("webglcontextlost", onContextLost);
      target.removeEventListener?.("webglcontextrestored", onContextRestored);
    };
  }

  #shouldKeepLoopRunning(): boolean {
    return (
      this.#animation.playing ||
      this.#frameCallbacks.size > 0 ||
      this.#cameraRig.needsFrame
    );
  }

  #render(force = false): void {
    if (this.#disposed || this.#contextLost) return;
    // Off-screen viewers (IntersectionObserver / hidden tab) keep their state
    // but must not draw; a capture or a resume passes `force`.
    if (this.#renderingPaused && !force) return;
    // OrbitControls dispatches "change" from inside `renderLoop.render()`; do
    // not re-invalidate while that exact frame is being drawn.
    if (this.#inDraw) return;
    if (!this.#frameLoop) {
      this.#drawFrame();
      return;
    }
    this.#frameLoop.invalidate(RenderDirty.All, { sync: force });
  }

  #drawFrame(): void {
    if (this.#disposed || this.#contextLost || this.#inDraw) return;
    this.#inDraw = true;
    try {
      // The earliest host-driven frame is also the earliest moment a listener can
      // exist, so construction-time skips are delivered here rather than lost.
      if (this.#constructed) this.#flushDegradations();
      // Dolly/orbit moves the camera without going through `autoFrame`, so the
      // clip planes follow it here — one comparison per frame, no allocations.
      this.#applyClipPlanes();
      // Instance matrices are sampled before anything reads the scene: a gizmo
      // drag moves the proxy, and the depth + colour passes must both see it.
      this.#batcher?.sync();
      // The shadow is a texture, not a shadow map: it has to be re-rendered when
      // the content moves, and it must happen outside the main scene render.
      this.#contactShadow.update();
      this.#renderLoop?.render();
    } finally {
      this.#inDraw = false;
    }
  }

  #ensureAnimationLoop(): void {
    if (this.#renderingPaused || this.#contextLost || !this.#frameLoop) return;
    this.#frameLoop.start();
  }

  #stopAnimationLoop(): void {
    this.#frameLoop.stop();
  }
}

/**
 * Camera-only equality for live sampling: lights/environment renders must not
 * be reported as camera movement.
 */
function sameCameraView(a: CameraView, b: CameraView): boolean {
  if (a.fov !== b.fov) return false;
  return (
    a.position[0] === b.position[0] &&
    a.position[1] === b.position[1] &&
    a.position[2] === b.position[2] &&
    a.target[0] === b.target[0] &&
    a.target[1] === b.target[1] &&
    a.target[2] === b.target[2]
  );
}
