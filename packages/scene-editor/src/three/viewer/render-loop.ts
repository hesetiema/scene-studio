import type * as THREE from "three";
import type { RendererHandle } from "../renderer-handle";
import type { OrbitControlsLike } from "./camera-rig";

export type CustomRenderFn = (
  renderer: RendererHandle,
  scene: THREE.Scene,
  camera: THREE.Camera,
) => void;

export interface RenderLoop {
  render(): void;
  /**
   * Plug in a custom render pass (e.g. Three.js `EffectComposer` for Bloom /
   * SSAO / OutlinePass) while keeping on-demand rendering and re-entrancy guards.
   * Pass `null` to restore direct `renderer.render(scene, camera)`.
   */
  setCustomRender(fn: CustomRenderFn | null): void;
  dispose(): void;
}

export interface RenderLoopOptions {
  renderer: RendererHandle;
  scene: THREE.Scene;
  camera: THREE.Camera;
  getOrbit: () => OrbitControlsLike | null;
}

/**
 * Single render entry point (reference: three-gltf-viewer's `Viewer#render`).
 *
 * Re-entrancy guard: OrbitControls dispatches "change" from `update()`, and the
 * change listener calls back into `render()` — unguarded this recurses until the
 * stack overflows (found by the D10 perf bench).
 */
export function createRenderLoop(options: RenderLoopOptions): RenderLoop {
  let rendering = false;
  let disposed = false;
  let customRender: CustomRenderFn | null = null;

  return {
    render(): void {
      if (rendering || disposed) return;
      rendering = true;
      try {
        options.getOrbit()?.update?.();
        if (customRender) {
          customRender(options.renderer, options.scene, options.camera);
        } else {
          options.renderer.render(options.scene, options.camera);
        }
      } finally {
        rendering = false;
      }
    },
    setCustomRender(fn: CustomRenderFn | null): void {
      customRender = fn;
    },
    dispose(): void {
      disposed = true;
      customRender = null;
    },
  };
}
