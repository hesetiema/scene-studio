import type * as THREE from "three";

/**
 * Narrow structural slice of THREE.WebGLRenderer that the runtime needs.
 * Lets tests inject stubs without a real GPU context.
 */
export interface RendererHandle {
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  setPixelRatio(value: number): void;
  dispose(): void;
  /**
   * Optional display settings. Present on a real WebGLRenderer; test stubs that
   * omit them make `setToneMapping` / `setExposure` a silent no-op.
   */
  toneMapping?: number;
  toneMappingExposure?: number;
  /** Set on a real `WebGLRenderer`; the capability gates key off it. */
  isWebGLRenderer?: boolean;
  /**
   * `WebGPURenderer` exposes `backend`. `isWebGPUBackend === false` means the
   * device was unavailable and three silently built its WebGL2 backend — the
   * one degradation a host cannot otherwise observe.
   */
  backend?: { isWebGPUBackend?: boolean };
  /**
   * `WebGPURenderer.init()` must resolve before the first render; it is
   * idempotent, so `ThreeRuntime.create()` can call it without knowing whether
   * the host already did.
   */
  init?(): Promise<void>;
}
