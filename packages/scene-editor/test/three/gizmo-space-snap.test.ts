// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { ThreeRuntime } from "../../src/three/three-runtime";
import { SCHEMA_VERSION } from "../../src/core/document/schema";
import { createDefaultViewState } from "../../src/core/document/default-view";

function stubRenderer() {
  return {
    render: vi.fn(),
    setSize: vi.fn(),
    setPixelRatio: vi.fn(),
    dispose: vi.fn(),
  };
}

function makeFakeControls() {
  const listeners = new Map<string, Set<(e: { object?: unknown }) => void>>();
  let attached: THREE.Object3D | null = null;
  return {
    get attached() {
      return attached;
    },
    setMode: vi.fn(),
    setSpace: vi.fn(),
    setTranslationSnap: vi.fn(),
    setRotationSnap: vi.fn(),
    setScaleSnap: vi.fn(),
    attach: vi.fn((obj: THREE.Object3D) => {
      attached = obj;
    }),
    detach: vi.fn(() => {
      attached = null;
    }),
    addEventListener(type: string, fn: (e: { object?: unknown }) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (e: { object?: unknown }) => void) {
      listeners.get(type)?.delete(fn);
    },
    emit(type: string) {
      for (const fn of listeners.get(type) ?? []) fn({ object: attached });
    },
  };
}

describe("ThreeRuntime gizmo space, snap, and multi-select pivot", () => {
  it("applies space and snap to TransformControls (and remembers before mount)", async () => {
    const canvas = document.createElement("canvas");
    const controls = makeFakeControls();

    const runtime = new ThreeRuntime({
      canvas,
      rendererFactory: () => stubRenderer(),
      transformControlsFactory: () => controls,
      enableControls: true,
      interactive: true,
    });
    await runtime.controlsReady;

    runtime.setTransformSpace("local");
    expect(runtime.transformSpace).toBe("local");
    expect(controls.setSpace).toHaveBeenCalledWith("local");

    runtime.setTransformSnap({ translation: 0.5, rotation: Math.PI / 4, scale: 0.1 });
    expect(controls.setTranslationSnap).toHaveBeenCalledWith(0.5);
    expect(controls.setRotationSnap).toHaveBeenCalledWith(Math.PI / 4);
    expect(controls.setScaleSnap).toHaveBeenCalledWith(0.1);

    runtime.setTransformSnap({ translation: null });
    expect(controls.setTranslationSnap).toHaveBeenCalledWith(null);

    runtime.flushDisposers();
  });

  it("attaches centroid pivot on multi-select and emits batch-transform-commit", async () => {
    const canvas = document.createElement("canvas");
    const controls = makeFakeControls();
    const runtime = new ThreeRuntime({
      canvas,
      rendererFactory: () => stubRenderer(),
      transformControlsFactory: () => controls,
      enableControls: true,
      interactive: true,
    });
    await runtime.controlsReady;

    await runtime.loadDocument({
      schemaVersion: SCHEMA_VERSION,
      sceneId: "s",
      revision: 0,
      objects: [
        { id: "a", type: "primitive", name: "A", geometry: { kind: "box" }, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        { id: "b", type: "primitive", name: "B", geometry: { kind: "box" }, position: [4, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      ],
      view: createDefaultViewState(),
    });

    const batches: unknown[] = [];
    runtime.events.on("batch-transform-commit", (p) => batches.push(p));

    runtime.select(["a", "b"]);
    const pivot = controls.attached!;
    expect(pivot).not.toBeNull();
    expect(pivot.name).toBe("__multi-select-pivot");
    // Centroid of (0,0,0) and (4,0,0) is (2,0,0).
    expect(pivot.position.toArray()).toEqual([2, 0, 0]);

    // Simulate a drag moving the pivot by +3 on X.
    controls.emit("mouseDown");
    pivot.position.x = 5;
    controls.emit("objectChange");
    controls.emit("mouseUp");

    expect(runtime.getObjectById("a")!.position.x).toBeCloseTo(3);
    expect(runtime.getObjectById("b")!.position.x).toBeCloseTo(7);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toEqual({
      transforms: [
        {
          id: "a",
          from: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          to: { position: [3, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        },
        {
          id: "b",
          from: { position: [4, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          to: { position: [7, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        },
      ],
    });

    // Switching back to single-select detaches the pivot.
    runtime.select(["a"]);
    expect(controls.attached).toBe(runtime.getObjectById("a"));
    expect(pivot.parent).toBeNull();

    runtime.flushDisposers();
  });
});
