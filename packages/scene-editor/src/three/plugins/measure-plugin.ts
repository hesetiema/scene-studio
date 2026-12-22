import * as THREE from "three";
import type { Vec3 } from "../../core/document/schema";
import type { PluginContext, SceneEditorPlugin } from "../../plugins/plugin";
import type { RuntimeContract } from "../../runtime/runtime-contract";
import { isThreePluginHost, type ThreePluginHost } from "./three-plugin-host";

export interface MeasurePluginOptions {
  /** Plugin id override. @default "measure" */
  id?: string;
  /** Line and marker color. @default 0xf59e0b */
  color?: number;
  /** Endpoint sphere radius in world units. @default 0.04 */
  markerRadius?: number;
}

export interface DistanceMeasurement {
  readonly id: string;
  readonly kind: "distance";
  readonly a: Vec3;
  readonly b: Vec3;
  readonly distance: number;
  readonly midpoint: Vec3;
  readonly label?: string;
}

export interface AngleMeasurement {
  readonly id: string;
  readonly kind: "angle";
  readonly a: Vec3;
  readonly vertex: Vec3;
  readonly c: Vec3;
  readonly radians: number;
  readonly degrees: number;
  readonly label?: string;
}

export type MeasurementRecord = DistanceMeasurement | AngleMeasurement;

export interface MeasurePlugin extends SceneEditorPlugin {
  /** Raycast a surface point under client coordinates via the runtime (returns `null` on miss). */
  pickSurfacePoint(clientX: number, clientY: number): Vec3 | null;
  /** Add a point-to-point distance measurement (display-only, never mutates document). */
  addDistance(a: Vec3, b: Vec3, label?: string): DistanceMeasurement;
  /** Add a 3-point angle measurement centered at `vertex`. */
  addAngle(a: Vec3, vertex: Vec3, c: Vec3, label?: string): AngleMeasurement;
  /** Remove a measurement by id. */
  remove(id: string): boolean;
  /** Remove all measurements. */
  clear(): void;
  /** Snapshot of all active measurements. */
  list(): MeasurementRecord[];
}

/** Pure distance between two 3D points. */
export function computeDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

/** Pure angle (radians & degrees) formed by `a - vertex - c`. */
export function computeAngle(a: Vec3, vertex: Vec3, c: Vec3): { radians: number; degrees: number } {
  const ux = a[0] - vertex[0];
  const uy = a[1] - vertex[1];
  const uz = a[2] - vertex[2];
  const vx = c[0] - vertex[0];
  const vy = c[1] - vertex[1];
  const vz = c[2] - vertex[2];
  const lu = Math.hypot(ux, uy, uz);
  const lv = Math.hypot(vx, vy, vz);
  if (lu === 0 || lv === 0) return { radians: 0, degrees: 0 };
  const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (lu * lv)));
  const radians = Math.acos(cos);
  return { radians, degrees: (radians * 180) / Math.PI };
}

/**
 * 3D distance & angle measurement overlay plugin for `ThreeRuntime`.
 *
 * Draws measurement lines and endpoint markers in an isolated overlay group
 * without modifying the document or any asset materials.
 */
export function createMeasurePlugin(options: MeasurePluginOptions = {}): MeasurePlugin {
  const id = options.id ?? "measure";
  const color = options.color ?? 0xf59e0b;
  const markerRadius = options.markerRadius ?? 0.04;

  let seq = 0;
  let contractRuntime: RuntimeContract | null = null;
  let runtime: ThreePluginHost | null = null;
  let rootGroup: THREE.Group | null = null;
  const records = new Map<string, MeasurementRecord>();
  const visuals = new Map<string, THREE.Group>();

  const disposeGroup = (group: THREE.Group): void => {
    group.traverse((node) => {
      if ((node as THREE.Mesh).geometry) (node as THREE.Mesh).geometry.dispose();
      const mat = (node as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
  };

  const buildVisual = (record: MeasurementRecord): THREE.Group => {
    const group = new THREE.Group();
    group.name = `measure:${record.id}`;
    const lineMat = new THREE.LineBasicMaterial({ color, depthTest: false });
    const markerMat = new THREE.MeshBasicMaterial({ color, depthTest: false });
    const points =
      record.kind === "distance"
        ? [
            new THREE.Vector3(...record.a),
            new THREE.Vector3(...record.b),
          ]
        : [
            new THREE.Vector3(...record.a),
            new THREE.Vector3(...record.vertex),
            new THREE.Vector3(...record.c),
          ];

    const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
    const line = new THREE.Line(lineGeo, lineMat);
    line.renderOrder = 999;
    group.add(line);

    const sphereGeo = new THREE.SphereGeometry(markerRadius, 12, 12);
    for (const pt of points) {
      const marker = new THREE.Mesh(sphereGeo, markerMat);
      marker.position.copy(pt);
      marker.renderOrder = 1000;
      group.add(marker);
    }
    return group;
  };

  const mountVisual = (record: MeasurementRecord): void => {
    if (!rootGroup) return;
    const visual = buildVisual(record);
    visuals.set(record.id, visual);
    rootGroup.add(visual);
    runtime?.render?.();
  };

  const clearVisuals = (): void => {
    for (const visual of visuals.values()) {
      rootGroup?.remove(visual);
      disposeGroup(visual);
    }
    visuals.clear();
  };

  return {
    id,
    install(context: PluginContext): void {
      contractRuntime = context.runtime;
      if (!isThreePluginHost(context.runtime)) {
        context.addDisposer(() => {
          contractRuntime = null;
        });
        return;
      }
      const rt = context.runtime;
      runtime = rt;
      rootGroup = new THREE.Group();
      rootGroup.name = "__scenio_measurements__";
      rt.scene.add(rootGroup);
      for (const rec of records.values()) mountVisual(rec);

      context.addDisposer(() => {
        clearVisuals();
        if (rootGroup) rt.scene.remove(rootGroup);
        rootGroup = null;
        runtime = null;
        contractRuntime = null;
        rt.render?.();
      });
    },
    pickSurfacePoint(clientX: number, clientY: number): Vec3 | null {
      const hit = contractRuntime?.positionAndNormalFromPoint?.(clientX, clientY);
      return hit ? [hit.position[0], hit.position[1], hit.position[2]] : null;
    },
    addDistance(a: Vec3, b: Vec3, label?: string): DistanceMeasurement {
      const distance = computeDistance(a, b);
      const midpoint: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const record: DistanceMeasurement = {
        id: `m-${++seq}`,
        kind: "distance",
        a: [a[0], a[1], a[2]],
        b: [b[0], b[1], b[2]],
        distance,
        midpoint,
        ...(label !== undefined ? { label } : {}),
      };
      records.set(record.id, record);
      mountVisual(record);
      return record;
    },
    addAngle(a: Vec3, vertex: Vec3, c: Vec3, label?: string): AngleMeasurement {
      const { radians, degrees } = computeAngle(a, vertex, c);
      const record: AngleMeasurement = {
        id: `m-${++seq}`,
        kind: "angle",
        a: [a[0], a[1], a[2]],
        vertex: [vertex[0], vertex[1], vertex[2]],
        c: [c[0], c[1], c[2]],
        radians,
        degrees,
        ...(label !== undefined ? { label } : {}),
      };
      records.set(record.id, record);
      mountVisual(record);
      return record;
    },
    remove(targetId: string): boolean {
      const existed = records.delete(targetId);
      const visual = visuals.get(targetId);
      if (visual) {
        rootGroup?.remove(visual);
        disposeGroup(visual);
        visuals.delete(targetId);
        runtime?.render?.();
      }
      return existed;
    },
    clear(): void {
      records.clear();
      clearVisuals();
      runtime?.render?.();
    },
    list(): MeasurementRecord[] {
      return [...records.values()];
    },
  };
}
