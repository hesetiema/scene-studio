import * as THREE from "three";
import type { PluginContext, SceneEditorPlugin } from "../../plugins/plugin";
import { isThreePluginHost, type ThreePluginHost } from "./three-plugin-host";

export type ClippingAxis = "x" | "y" | "z";

export interface ClippingPluginOptions {
  /** Plugin id override. @default "clipping" */
  id?: string;
  /** Render a visual `THREE.PlaneHelper` for each active plane. @default true */
  showHelper?: boolean;
  /** Size of the visual plane helper in world units. @default 4 */
  helperSize?: number;
  /** Color of the visual plane helper. @default 0x38bdf8 */
  helperColor?: number;
}

export interface ClippingPlaneSpec {
  /** Plane normal (will be normalized). */
  normal: readonly [number, number, number];
  /** Signed distance from the origin along the normal. */
  constant: number;
}

export interface ClippingPlugin extends SceneEditorPlugin {
  /** Enable or disable all configured clipping planes. */
  setEnabled(enabled: boolean): void;
  /** Toggle visibility of the visual `PlaneHelper` overlay. */
  setShowHelper(show: boolean): void;
  /** Convenience: set a single axis-aligned section plane (e.g. `"y"`, `1.2`). */
  setAxisPlane(axis: ClippingAxis, constant: number, negate?: boolean): void;
  /** Replace active clipping planes with arbitrary plane specifications. */
  setPlanes(planes: readonly ClippingPlaneSpec[]): void;
  /** Remove all clipping planes and helpers. */
  clear(): void;
  /** Read current plugin state. */
  getState(): { enabled: boolean; showHelper: boolean; planes: ClippingPlaneSpec[] };
}

const AXIS_NORMALS: Record<ClippingAxis, readonly [number, number, number]> = {
  x: [-1, 0, 0],
  y: [0, -1, 0],
  z: [0, 0, -1],
};

/**
 * Interactive section/clipping-plane plugin for `ThreeRuntime` (WebGL2 backend).
 *
 * Uses `WebGLRenderer.clippingPlanes` (display-only, never persisted to the
 * document). Each visual `PlaneHelper` is offset by `+1e-3` along the plane
 * normal so it stays on the unclipped side and never self-clips.
 */
export function createClippingPlugin(options: ClippingPluginOptions = {}): ClippingPlugin {
  const id = options.id ?? "clipping";
  const helperSize = options.helperSize ?? 4;
  const helperColor = options.helperColor ?? 0x38bdf8;

  let enabled = true;
  let showHelper = options.showHelper ?? true;
  let specs: ClippingPlaneSpec[] = [];
  let runtime: ThreePluginHost | null = null;
  let helperGroup: THREE.Group | null = null;
  let prevPlanes: THREE.Plane[] | undefined;

  const disposeHelpers = (): void => {
    if (!helperGroup) return;
    for (const child of [...helperGroup.children]) {
      helperGroup.remove(child);
      (child as THREE.PlaneHelper).dispose?.();
    }
  };

  const sync = (): void => {
    if (!runtime) return;
    const threePlanes = enabled
      ? specs.map((s) => {
          const n = new THREE.Vector3(s.normal[0], s.normal[1], s.normal[2]);
          if (n.lengthSq() === 0) n.set(0, -1, 0);
          else n.normalize();
          return new THREE.Plane(n, s.constant);
        })
      : [];

    runtime.renderer.clippingPlanes = threePlanes;

    disposeHelpers();
    if (helperGroup && enabled && showHelper) {
      for (const plane of threePlanes) {
        // Offset helper slightly onto the unclipped half-space so global
        // `renderer.clippingPlanes` does not clip the helper's own quad.
        const visualPlane = new THREE.Plane(plane.normal.clone(), plane.constant + 1e-3);
        helperGroup.add(new THREE.PlaneHelper(visualPlane, helperSize, helperColor));
      }
    }
    runtime.render?.();
  };

  return {
    id,
    install(context: PluginContext): void {
      if (!isThreePluginHost(context.runtime)) return;
      const rt = context.runtime;
      runtime = rt;
      prevPlanes = Array.isArray(rt.renderer.clippingPlanes)
        ? [...rt.renderer.clippingPlanes]
        : undefined;
      helperGroup = new THREE.Group();
      helperGroup.name = "__scenio_clipping_helpers__";
      rt.scene.add(helperGroup);
      sync();

      context.addDisposer(() => {
        disposeHelpers();
        if (helperGroup) {
          rt.scene.remove(helperGroup);
        }
        helperGroup = null;
        rt.renderer.clippingPlanes = prevPlanes ?? [];
        rt.render?.();
        runtime = null;
      });
    },
    setEnabled(next: boolean): void {
      enabled = next;
      sync();
    },
    setShowHelper(next: boolean): void {
      showHelper = next;
      sync();
    },
    setAxisPlane(axis: ClippingAxis, constant: number, negate = false): void {
      const base = AXIS_NORMALS[axis];
      const sign = negate ? -1 : 1;
      specs = [{ normal: [base[0] * sign, base[1] * sign, base[2] * sign], constant }];
      enabled = true;
      sync();
    },
    setPlanes(next: readonly ClippingPlaneSpec[]): void {
      specs = next.map((p) => ({
        normal: [p.normal[0], p.normal[1], p.normal[2]],
        constant: p.constant,
      }));
      sync();
    },
    clear(): void {
      specs = [];
      sync();
    },
    getState() {
      return {
        enabled,
        showHelper,
        planes: specs.map((p) => ({
          normal: [p.normal[0], p.normal[1], p.normal[2]] as readonly [number, number, number],
          constant: p.constant,
        })),
      };
    },
  };
}
