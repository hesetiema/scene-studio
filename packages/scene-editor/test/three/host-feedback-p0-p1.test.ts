// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { ThreeRuntime } from "../../src/three/three-runtime";
import type { CustomObjectHandle } from "../../src/three/viewer/object-store";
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
    showX: true,
    showY: true,
    showZ: true,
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ThreeRuntime P0/P1 host feedback features", () => {
  it("coalesces multiple invalidate() calls into a single rAF draw (unlike sync render())", () => {
    const callbacks: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      callbacks.push(cb);
      return callbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const renderer = stubRenderer();
    const runtime = new ThreeRuntime({
      canvas: document.createElement("canvas"),
      rendererFactory: () => renderer,
      enableControls: false,
    });

    // Flush any construction-time scheduled frame.
    while (callbacks.length > 0) callbacks.shift()!(16);
    renderer.render.mockClear();

    // Multiple invalidate() calls in the same tick coalesce into 1 scheduled draw.
    runtime.invalidate();
    runtime.invalidate();
    runtime.invalidate();
    expect(renderer.render).not.toHaveBeenCalled();
    expect(callbacks.length).toBe(1);

    callbacks.shift()!(32);
    expect(renderer.render).toHaveBeenCalledTimes(1);

    // Synchronous render() draws immediately.
    runtime.render();
    expect(renderer.render).toHaveBeenCalledTimes(2);

    runtime.flushDisposers();
  });

  it("supports custom object in-place update(params, dto) hook via updateObjectParams()", async () => {
    const renderer = stubRenderer();
    const runtime = new ThreeRuntime({
      canvas: document.createElement("canvas"),
      rendererFactory: () => renderer,
      enableControls: false,
    });

    const created: THREE.Mesh[] = [];
    const updates: Array<{ params: Record<string, unknown> | undefined; dtoParams: unknown }> = [];
    const disposes = vi.fn();

    runtime.registerObjectFactory("bbox", (dto) => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshBasicMaterial({ color: (dto.params?.color as string) ?? "#ffffff" }),
      );
      created.push(mesh);
      return {
        object: mesh,
        update(params, updatedDto) {
          updates.push({ params, dtoParams: updatedDto.params });
          if (typeof params?.color === "string") {
            (mesh.material as THREE.MeshBasicMaterial).color.set(params.color);
          }
        },
        dispose: disposes,
      } satisfies CustomObjectHandle;
    });

    await runtime.loadDocument({
      schemaVersion: SCHEMA_VERSION,
      sceneId: "custom-update",
      revision: 0,
      objects: [
        {
          id: "box-1",
          type: "custom",
          factory: "bbox",
          name: "Car",
          params: { color: "#ff0000" },
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: "prim-1",
          type: "primitive",
          name: "Box",
          geometry: { kind: "box" },
          position: [2, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
      view: createDefaultViewState(),
    });

    expect(created).toHaveLength(1);
    const liveMesh = runtime.getObjectById("box-1");
    expect(liveMesh).toBe(created[0]);

    // Update in place without remounting.
    expect(runtime.updateObjectParams("box-1", { color: "#00ff00", selected: true })).toBe(true);
    expect(created).toHaveLength(1);
    expect(runtime.getObjectById("box-1")).toBe(liveMesh);
    expect(updates).toEqual([
      {
        params: { color: "#00ff00", selected: true },
        dtoParams: { color: "#00ff00", selected: true },
      },
    ]);
    expect((liveMesh as THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>).material.color.getHexString()).toBe(
      "00ff00",
    );

    // Non-custom / unknown ids return false.
    expect(runtime.updateObjectParams("prim-1", { color: "#0000ff" })).toBe(false);
    expect(runtime.updateObjectParams("missing", { color: "#0000ff" })).toBe(false);

    // Removing the object cleans up its updater and calls dispose.
    runtime.removeObject("box-1");
    expect(disposes).toHaveBeenCalledTimes(1);
    expect(runtime.updateObjectParams("box-1", { color: "#ffffff" })).toBe(false);

    runtime.flushDisposers();
  });

  it("supports Z-up coordinate system (camera.up, GridHelper XY plane, and Z-up framing)", async () => {
    const runtime = new ThreeRuntime({
      canvas: document.createElement("canvas"),
      rendererFactory: () => stubRenderer(),
      enableControls: false,
      upAxis: "z",
    });

    expect(runtime.upAxis).toBe("z");
    expect(runtime.camera.up.toArray()).toEqual([0, 0, 1]);

    const grid = runtime.scene.children.find((c) => c instanceof THREE.GridHelper);
    expect(grid).toBeDefined();
    expect(grid!.rotation.x).toBeCloseTo(Math.PI / 2);

    await runtime.loadDocument({
      schemaVersion: SCHEMA_VERSION,
      sceneId: "z-up-scene",
      revision: 0,
      objects: [
        {
          id: "b1",
          type: "primitive",
          name: "Box",
          geometry: { kind: "box", width: 2, height: 2, depth: 2 },
          position: [0, 0, 1],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
      view: createDefaultViewState(),
    });

    runtime.autoFrame();
    // In Z-up, front is -Y and elevation is +Z above center (0, 0, 1).
    expect(runtime.camera.position.x).toBeCloseTo(0);
    expect(runtime.camera.position.y).toBeLessThan(0);
    expect(runtime.camera.position.z).toBeGreaterThan(1);

    runtime.frameViewer();
    expect(runtime.camera.position.x).toBeCloseTo(0);
    expect(runtime.camera.position.y).toBeLessThan(0);
    expect(runtime.camera.position.z).toBeGreaterThan(1);

    runtime.flushDisposers();
  });

  it("manages read-only overlayRoot with clip-plane bounds and autoClipPlanes opt-out", () => {
    const runtime = new ThreeRuntime({
      canvas: document.createElement("canvas"),
      rendererFactory: () => stubRenderer(),
      enableControls: false,
    });

    expect(runtime.overlayRoot.parent).toBe(runtime.scene);
    expect(runtime.autoClipPlanes).toBe(true);

    // Mount a large distant point cloud (1000m span) with ZERO document objects.
    const geom = new THREE.BufferGeometry();
    geom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-500, -500, 0, 500, 500, 100], 3),
    );
    const cloud = new THREE.Points(geom, new THREE.PointsMaterial());
    const disposeOverlay = runtime.registerOverlay(cloud);

    runtime.render();
    // Far plane must expand to cover the 1000m overlay cloud (far >> 1000).
    expect(runtime.camera.far).toBeGreaterThan(10_000);

    // autoFrame() falls back to overlayRoot bounds when document is empty.
    runtime.autoFrame();
    expect(runtime.camera.position.length()).toBeGreaterThan(100);

    // Disposer removes the overlay idempotently.
    disposeOverlay();
    disposeOverlay();
    expect(runtime.overlayRoot.children).toHaveLength(0);

    // autoClipPlanes: false preserves manual near/far across renders.
    runtime.setAutoClipPlanes(false);
    expect(runtime.autoClipPlanes).toBe(false);
    runtime.camera.near = 0.25;
    runtime.camera.far = 2500;
    runtime.render();
    expect(runtime.camera.near).toBe(0.25);
    expect(runtime.camera.far).toBe(2500);

    geom.dispose();
    (cloud.material as THREE.Material).dispose();
    runtime.flushDisposers();
  });

  it("exposes setTransformAxes, isGizmoDragging, and gizmo-drag-start/end events", async () => {
    const controls = makeFakeControls();
    const runtime = new ThreeRuntime({
      canvas: document.createElement("canvas"),
      rendererFactory: () => stubRenderer(),
      transformControlsFactory: () => controls,
      enableControls: true,
      interactive: true,
    });
    await runtime.controlsReady;

    expect(runtime.transformAxes).toEqual({ x: true, y: true, z: true });
    runtime.setTransformAxes({ x: false, y: false, z: true });
    expect(runtime.transformAxes).toEqual({ x: false, y: false, z: true });
    expect(controls.showX).toBe(false);
    expect(controls.showY).toBe(false);
    expect(controls.showZ).toBe(true);

    await runtime.loadDocument({
      schemaVersion: SCHEMA_VERSION,
      sceneId: "gizmo-events",
      revision: 0,
      objects: [
        {
          id: "a",
          type: "primitive",
          name: "A",
          geometry: { kind: "box" },
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
      view: createDefaultViewState(),
    });

    const dragLog: Array<{ type: string; ids: string[] }> = [];
    runtime.events.on("gizmo-drag-start", ({ ids }) => dragLog.push({ type: "start", ids }));
    runtime.events.on("gizmo-drag-end", ({ ids }) => dragLog.push({ type: "end", ids }));

    runtime.select(["a"]);
    expect(runtime.isGizmoDragging).toBe(false);

    controls.emit("mouseDown");
    expect(runtime.isGizmoDragging).toBe(true);
    expect(dragLog).toEqual([{ type: "start", ids: ["a"] }]);

    controls.emit("mouseUp");
    expect(runtime.isGizmoDragging).toBe(false);
    expect(dragLog).toEqual([
      { type: "start", ids: ["a"] },
      { type: "end", ids: ["a"] },
    ]);

    // Clearing selection mid-drag still emits a balanced gizmo-drag-end.
    controls.emit("mouseDown");
    expect(runtime.isGizmoDragging).toBe(true);
    runtime.clearSelection();
    expect(runtime.isGizmoDragging).toBe(false);
    expect(dragLog).toHaveLength(4);
    expect(dragLog[3]?.type).toBe("end");

    runtime.flushDisposers();
  });

  it("emits context-lost and context-restored events on RuntimeEventBus", () => {
    const canvas = document.createElement("canvas");
    const runtime = new ThreeRuntime({
      canvas,
      rendererFactory: () => stubRenderer(),
      enableControls: false,
    });

    const lost: Array<{ reason: string }> = [];
    const restored: unknown[] = [];
    runtime.events.on("context-lost", (p) => lost.push(p));
    runtime.events.on("context-restored", (p) => restored.push(p));

    canvas.dispatchEvent(new Event("webglcontextlost"));
    expect(runtime.contextLost).toBe(true);
    expect(lost).toHaveLength(1);
    expect(lost[0]?.reason).toMatch(/context lost/i);

    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(runtime.contextLost).toBe(false);
    expect(restored).toHaveLength(1);

    runtime.flushDisposers();
  });
});
