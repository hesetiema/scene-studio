import type * as THREE from "three";
import type { RuntimeContract } from "../../runtime/runtime-contract";
import type { RendererHandle } from "../renderer-handle";

/**
 * Narrow structural host interface exposed by `ThreeRuntime` (and compatible
 * Three.js runtimes) to Three-specific plugins without leaking `three` into
 * `PluginContext` / `RuntimeContract`.
 */
export interface ThreePluginHost {
  readonly scene: THREE.Scene;
  readonly renderer: RendererHandle & {
    clippingPlanes?: THREE.Plane[];
    localClippingEnabled?: boolean;
  };
  render?(): void;
}

/**
 * Runtime type guard for Three.js plugins installed via `editor.use(plugin)`.
 * Returns `false` on headless `FakeRuntime` or non-Three runtimes so plugins
 * degrade gracefully without unsafe type casts.
 */
export function isThreePluginHost(
  runtime: RuntimeContract,
): runtime is RuntimeContract & ThreePluginHost {
  const candidate = runtime as Partial<ThreePluginHost>;
  return (
    typeof candidate.scene === "object" &&
    candidate.scene !== null &&
    (candidate.scene as { isScene?: boolean }).isScene === true &&
    typeof candidate.renderer === "object" &&
    candidate.renderer !== null &&
    typeof candidate.renderer.render === "function"
  );
}
