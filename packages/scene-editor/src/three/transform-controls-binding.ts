import type { Object3D, Vector3 } from "three";

export interface TransformSnapshot {
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
}

/** Events `TransformControlsBinding` subscribes to (subset of three's `TransformControlsEventMap`). */
export type TransformControlsEventType = "mouseDown" | "objectChange" | "mouseUp";

/** Minimal structural interface for THREE.TransformControls (D15 adapter). */
export interface TransformControlsLike {
  addEventListener(
    type: TransformControlsEventType,
    listener: (event: { object?: Object3D | unknown }) => void,
  ): void;
  removeEventListener?(
    type: TransformControlsEventType,
    listener?: (event: { object?: Object3D | unknown }) => void,
  ): void;
  attach(object: Object3D): void;
  detach(): void;
  /** Optional: enable/disable pointer interaction without detaching selection. */
  enabled?: boolean;
  /** Optional: translate / rotate / scale tool switch (real TransformControls has it). */
  setMode?(mode: "translate" | "rotate" | "scale"): void;
  /** Optional: world / local coordinate space switch. */
  setSpace?(space: "world" | "local"): void;
  /** Optional: grid snap increments (null disables). */
  setTranslationSnap?(snap: number | null): void;
  setRotationSnap?(snap: number | null): void;
  setScaleSnap?(snap: number | null): void;
  /** Optional: per-axis handle visibility flags (real TransformControls has them). */
  showX?: boolean;
  showY?: boolean;
  showZ?: boolean;
}

export interface TransformControlsBindingOptions {
  controls: TransformControlsLike;
  /** Returns the currently selected Object3D (or null). */
  getSelectedObject: () => Object3D | null;
  /** Called once per completed drag with { from, to }. */
  onTransform: (t: { from: TransformSnapshot; to: TransformSnapshot }) => void;
  /** Optional hook fired on pointer down before the drag begins. */
  onDragStart?: () => void;
  /** Optional hook fired on every gizmo change during a drag. */
  onDragChange?: () => void;
  /** Optional hook fired when a drag ends (after commit, or on detach/dispose). */
  onDragEnd?: () => void;
}

export interface TransformControlsBinding {
  /** `true` between `mouseDown` and `mouseUp` (or `detach`/`dispose`). */
  readonly dragging: boolean;
  /** Call when the attached object is replaced (re-read from position). */
  updateSelectedObject(obj: Object3D | null): void;
  attach(obj: Object3D): void;
  detach(): void;
  dispose(): void;
}

function snapshot(obj: Object3D | { position: Vector3 }): TransformSnapshot {
  const p = (obj as Object3D).position;
  const r = (obj as Object3D).rotation;
  const s = (obj as Object3D).scale;
  return {
    position: [p.x, p.y, p.z],
    rotation: r ? [r.x, r.y, r.z] : [0, 0, 0],
    scale: s ? [s.x, s.y, s.z] : [1, 1, 1],
  };
}

/**
 * TransformControls adapter (D15): one continuous drag → exactly one
 * Transform (from@mouseDown, to@mouseUp). mouseUp without mouseDown is ignored.
 */
export function createTransformControlsBinding(
  options: TransformControlsBindingOptions,
): TransformControlsBinding {
  const { controls, getSelectedObject, onTransform, onDragStart, onDragChange, onDragEnd } =
    options;
  let selected: Object3D | null = null;
  let from: TransformSnapshot | null = null;
  let dragging = false;

  const finishDrag = (): void => {
    if (!dragging) return;
    dragging = false;
    onDragEnd?.();
  };

  const onMouseDown = (): void => {
    if (controls.enabled === false) return;
    const obj = selected ?? getSelectedObject();
    if (!obj) {
      from = null;
      return;
    }
    from = snapshot(obj);
    dragging = true;
    onDragStart?.();
  };

  const onObjectChange = (): void => {
    if (!from) return;
    onDragChange?.();
  };

  const onMouseUp = (): void => {
    if (!from) return;
    const obj = selected ?? getSelectedObject();
    const start = from;
    from = null;
    if (!obj) {
      finishDrag();
      return;
    }
    const to = snapshot(obj);
    try {
      onTransform({ from: start, to });
    } finally {
      finishDrag();
    }
  };

  controls.addEventListener("mouseDown", onMouseDown);
  controls.addEventListener("objectChange", onObjectChange);
  controls.addEventListener("mouseUp", onMouseUp);

  return {
    get dragging(): boolean {
      return dragging;
    },
    updateSelectedObject(obj: Object3D | null): void {
      selected = obj;
    },
    attach(obj: Object3D): void {
      selected = obj;
      controls.attach(obj);
    },
    detach(): void {
      selected = null;
      from = null;
      finishDrag();
      controls.detach();
    },
    dispose(): void {
      selected = null;
      from = null;
      finishDrag();
      controls.removeEventListener?.("mouseDown", onMouseDown);
      controls.removeEventListener?.("objectChange", onObjectChange);
      controls.removeEventListener?.("mouseUp", onMouseUp);
    },
  };
}
