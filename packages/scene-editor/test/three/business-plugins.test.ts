import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import {
  computeAngle,
  computeDistance,
  createAnnotationPlugin,
  createClippingPlugin,
  createMeasurePlugin,
  createRenderLoop,
  isThreePluginHost,
  ThreeRuntime,
  type RendererHandle,
} from "../../src/three-entry";
import { createEmptyDocument, createSceneEditor, FakeRuntime } from "../../src/index";

function makeStubCanvas(): HTMLCanvasElement {
  return {
    clientWidth: 640,
    clientHeight: 360,
    width: 640,
    height: 360,
    style: {} as CSSStyleDeclaration,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 640,
      height: 360,
      right: 640,
      bottom: 360,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  } as unknown as HTMLCanvasElement;
}

function makeStubRenderer(): RendererHandle & { clippingPlanes: THREE.Plane[] } {
  return {
    clippingPlanes: [],
    render: vi.fn(),
    setSize: vi.fn(),
    setPixelRatio: vi.fn(),
    dispose: vi.fn(),
  };
}

describe("Three.js business tool plugins & custom render hook (real ThreeRuntime integration)", () => {
  it("isThreePluginHost distinguishes ThreeRuntime from FakeRuntime", () => {
    expect(isThreePluginHost(new FakeRuntime())).toBe(false);
    const rt = new ThreeRuntime({
      canvas: makeStubCanvas(),
      rendererFactory: () => makeStubRenderer(),
      enableControls: false,
    });
    expect(isThreePluginHost(rt)).toBe(true);
    rt.flushDisposers();
  });

  it("ThreeRuntime.setCustomRender wires through RenderLoop and forwards resize to onResize", () => {
    const renderer = makeStubRenderer();
    const rt = new ThreeRuntime({
      canvas: makeStubCanvas(),
      rendererFactory: () => renderer,
      enableControls: false,
    });
    const customPass = vi.fn();
    const onResize = vi.fn();

    rt.setCustomRender(customPass, { onResize });
    expect(onResize).toHaveBeenCalledWith(640, 360);
    rt.render();
    expect(customPass).toHaveBeenCalled();

    rt.resize(800, 600);
    expect(onResize).toHaveBeenLastCalledWith(800, 600);

    const callsBeforeRestore = (renderer.render as ReturnType<typeof vi.fn>).mock.calls.length;
    rt.setCustomRender(null);
    rt.render();
    expect((renderer.render as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(
      callsBeforeRestore,
    );

    rt.flushDisposers();
  });

  it("RenderLoop.setCustomRender routes frames through a post-processing pass and restores cleanly", () => {
    const baseRender = vi.fn();
    const customPass = vi.fn();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const loop = createRenderLoop({
      renderer: {
        render: baseRender,
        setSize: vi.fn(),
        setPixelRatio: vi.fn(),
        dispose: vi.fn(),
      },
      scene,
      camera,
      getOrbit: () => null,
    });

    loop.render();
    expect(baseRender).toHaveBeenCalledTimes(1);

    loop.setCustomRender(customPass);
    loop.render();
    expect(baseRender).toHaveBeenCalledTimes(1);
    expect(customPass).toHaveBeenCalledTimes(1);

    loop.setCustomRender(null);
    loop.render();
    expect(baseRender).toHaveBeenCalledTimes(2);
    loop.dispose();
  });

  it("integrates clipping, measure, and annotation plugins through createSceneEditor({ runtime: ThreeRuntime })", async () => {
    const renderer = makeStubRenderer();
    const rt = new ThreeRuntime({
      canvas: makeStubCanvas(),
      rendererFactory: () => renderer,
      enableControls: false,
    });
    const editor = createSceneEditor({ runtime: rt });
    await editor.loadDocument(createEmptyDocument({ sceneId: "plugins-int" }));

    // 1. Clipping plugin: sets renderer.clippingPlanes & offsets PlaneHelper by +1e-3
    const clipping = createClippingPlugin({ showHelper: true });
    editor.use(clipping);
    clipping.setAxisPlane("y", 1.5);
    expect(renderer.clippingPlanes).toHaveLength(1);
    expect(renderer.clippingPlanes[0]!.constant).toBe(1.5);
    const helperGroup = rt.scene.getObjectByName("__scenio_clipping_helpers__");
    expect(helperGroup?.children).toHaveLength(1);
    const planeHelper = helperGroup!.children[0] as THREE.PlaneHelper;
    expect(planeHelper.plane.constant).toBeCloseTo(1.501, 5);

    // 2. Measure plugin: computes exact geometry & adds overlay
    expect(computeDistance([0, 0, 0], [3, 4, 0])).toBeCloseTo(5, 6);
    expect(computeAngle([1, 0, 0], [0, 0, 0], [0, 1, 0]).degrees).toBeCloseTo(90, 6);
    const measure = createMeasurePlugin();
    editor.use(measure);
    const d = measure.addDistance([0, 0, 0], [0, 2, 0], "Height");
    const a = measure.addAngle([1, 0, 0], [0, 0, 0], [0, 1, 0], "Corner");
    expect(d.distance).toBeCloseTo(2, 6);
    expect(a.degrees).toBeCloseTo(90, 6);
    expect(rt.scene.getObjectByName("__scenio_measurements__")?.children).toHaveLength(2);

    // 3. Annotation plugin: projects through real ThreeRuntime camera
    const annotations = createAnnotationPlugin();
    editor.use(annotations);
    annotations.add({
      id: "valve-1",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      title: "Main Valve",
      body: "Inspect quarterly",
    });
    const projected = annotations.getProjected();
    expect(projected).toHaveLength(1);
    expect(projected[0]!.inFront).toBe(true);
    expect(rt.scene.getObjectByName("__scenio_annotations__")?.children).toHaveLength(1);

    // 4. Uninstall cleans up all scene groups & restores clippingPlanes
    editor.unuse(clipping.id);
    editor.unuse(measure.id);
    editor.unuse(annotations.id);
    expect(renderer.clippingPlanes).toHaveLength(0);
    expect(rt.scene.getObjectByName("__scenio_clipping_helpers__")).toBeUndefined();
    expect(rt.scene.getObjectByName("__scenio_measurements__")).toBeUndefined();
    expect(rt.scene.getObjectByName("__scenio_annotations__")).toBeUndefined();

    editor.destroy();
  });
});
