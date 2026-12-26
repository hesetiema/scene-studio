import type * as THREE from "three";
import type { TransformAxes, TransformSnap, TransformSpace } from "../../runtime/runtime-contract";
import {
  createTransformControlsBinding,
  type TransformControlsBinding,
  type TransformControlsLike,
  type TransformSnapshot,
} from "../transform-controls-binding";

export type { TransformAxes, TransformSnap, TransformSpace } from "../../runtime/runtime-contract";

/** Gizmo mode exposed by the three runtime (translate is the default tool). */
export type TransformMode = "translate" | "rotate" | "scale";

/** Minimal TransformControls surface, including the 0.18x helper split. */
export type GizmoControls = TransformControlsLike & {
  update?: () => void;
  getHelper?: () => THREE.Object3D;
  dispose?: () => void;
};

export interface GizmoRigOptions {
  scene: THREE.Scene;
  camera: THREE.Camera;
  domElement: HTMLElement;
  initialMode: TransformMode;
  initialSpace?: TransformSpace;
  getSelectedObject: () => THREE.Object3D | null;
  /** Optional hook fired on pointer down before a drag begins. */
  onDragStart?: () => void;
  /** Optional hook fired on every gizmo change during a drag. */
  onDragChange?: () => void;
  /** Optional hook fired when a drag ends (after commit, or on detach/dispose). */
  onDragEnd?: () => void;
  /** One completed drag → one command (D15). */
  onCommit: (payload: { from: TransformSnapshot; to: TransformSnapshot }) => void;
  /** Injectable seam: defaults to three's TransformControls, lazily imported. */
  factory?: (camera: THREE.Camera, domElement: HTMLElement) => GizmoControls | null;
}

export interface GizmoRig {
  /** Resolves when the addon mounted, or immediately if it is unavailable. */
  readonly ready: Promise<void>;
  readonly controls: GizmoControls | null;
  readonly mode: TransformMode;
  readonly space: TransformSpace;
  readonly snap: Readonly<TransformSnap>;
  readonly axes: Readonly<Required<TransformAxes>>;
  readonly dragging: boolean;
  mount(controls: GizmoControls | null | undefined): void;
  /** Lazily import three's TransformControls. Never rejects. */
  mountDefault(): Promise<void>;
  setMode(mode: TransformMode): void;
  setSpace(space: TransformSpace): void;
  setSnap(snap: TransformSnap): void;
  setAxes(axes: TransformAxes): void;
  /** Temporarily pause/resume gizmo pointer handling without clearing selection. */
  setEnabled(enabled: boolean): void;
  /** Re-attach (or detach) the gizmo after a selection change. */
  syncSelection(object: THREE.Object3D | null): void;
  dispose(): void;
}

/**
 * TransformControls lifecycle + drag→command binding (reference: `addGUI`
 * camera/object controls). Mounting is lazy so unit tests never pay for
 * examples/jsm side effects.
 */
export function createGizmoRig(options: GizmoRigOptions): GizmoRig {
  let controls: GizmoControls | null = null;
  let binding: TransformControlsBinding | null = null;
  let mode = options.initialMode;
  let space: TransformSpace = options.initialSpace ?? "world";
  let snap: TransformSnap = {};
  let axes: Required<TransformAxes> = { x: true, y: true, z: true };
  let enabled = true;
  let resolved = false;
  let mountGen = 0;

  const applySnap = (target: GizmoControls | null, next: TransformSnap): void => {
    if (!target) return;
    if ("translation" in next) target.setTranslationSnap?.(next.translation ?? null);
    if ("rotation" in next) target.setRotationSnap?.(next.rotation ?? null);
    if ("scale" in next) target.setScaleSnap?.(next.scale ?? null);
  };

  const applyAxes = (target: GizmoControls | null, next: Required<TransformAxes>): void => {
    if (!target) return;
    if ("showX" in target || target.showX === undefined) target.showX = next.x;
    if ("showY" in target || target.showY === undefined) target.showY = next.y;
    if ("showZ" in target || target.showZ === undefined) target.showZ = next.z;
  };

  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  const settle = (): void => {
    if (resolved) return;
    resolved = true;
    resolveReady();
  };

  const removeHelper = (target: GizmoControls): void => {
    const helper = target.getHelper?.() ?? (target as unknown as THREE.Object3D);
    if ((helper as THREE.Object3D | undefined)?.isObject3D) {
      options.scene.remove(helper as THREE.Object3D);
    }
  };

  const rig: GizmoRig = {
    get ready(): Promise<void> {
      return ready;
    },
    get controls(): GizmoControls | null {
      return controls;
    },
    get mode(): TransformMode {
      return mode;
    },
    get space(): TransformSpace {
      return space;
    },
    get snap(): Readonly<TransformSnap> {
      return { ...snap };
    },
    get axes(): Readonly<Required<TransformAxes>> {
      return { ...axes };
    },
    get dragging(): boolean {
      return binding?.dragging ?? false;
    },
    mount(next: GizmoControls | null | undefined): void {
      if (!next) {
        settle();
        return;
      }
      try {
        controls = next;
        next.setMode?.(mode);
        next.setSpace?.(space);
        applySnap(next, snap);
        applyAxes(next, axes);
        if ("enabled" in next) next.enabled = enabled;
        const helper = next.getHelper?.() ?? (next as unknown as THREE.Object3D);
        if ((helper as THREE.Object3D | undefined)?.isObject3D) {
          const object3d = helper as THREE.Object3D;
          if (!options.scene.getObjectById(object3d.id)) options.scene.add(object3d);
        }
        binding = createTransformControlsBinding({
          controls: next,
          getSelectedObject: options.getSelectedObject,
          onTransform: options.onCommit,
          ...(options.onDragStart ? { onDragStart: options.onDragStart } : {}),
          ...(options.onDragChange ? { onDragChange: options.onDragChange } : {}),
          ...(options.onDragEnd ? { onDragEnd: options.onDragEnd } : {}),
        });
      } catch {
        // A broken/incompatible addon must not take the runtime down.
        controls = null;
        binding = null;
      } finally {
        settle();
      }
    },
    async mountDefault(): Promise<void> {
      const gen = ++mountGen;
      try {
        const { TransformControls } = await import(
          "three/examples/jsm/controls/TransformControls.js"
        );
        if (gen !== mountGen) return;
        rig.mount(
          new TransformControls(
            options.camera,
            options.domElement,
          ) as unknown as GizmoControls,
        );
      } catch {
        settle();
      }
    },
    setMode(next: TransformMode): void {
      mode = next;
      controls?.setMode?.(next);
    },
    setSpace(next: TransformSpace): void {
      space = next;
      controls?.setSpace?.(next);
    },
    setSnap(next: TransformSnap): void {
      snap = { ...snap, ...next };
      applySnap(controls, next);
    },
    setAxes(next: TransformAxes): void {
      axes = {
        x: next.x ?? axes.x,
        y: next.y ?? axes.y,
        z: next.z ?? axes.z,
      };
      applyAxes(controls, axes);
    },
    setEnabled(next: boolean): void {
      enabled = next;
      if (controls && "enabled" in controls) {
        controls.enabled = next;
      }
    },
    syncSelection(object: THREE.Object3D | null): void {
      if (!binding) return;
      if (object) {
        binding.attach(object);
        binding.updateSelectedObject(object);
      } else {
        binding.detach();
      }
    },
    dispose(): void {
      mountGen += 1;
      binding?.dispose();
      binding = null;
      if (controls) {
        removeHelper(controls);
        controls.detach?.();
        controls.dispose?.();
        controls = null;
      }
      settle();
    },
  };

  return rig;
}
