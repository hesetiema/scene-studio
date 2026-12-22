import * as THREE from "three";
import type { Vec3 } from "../../core/document/schema";
import type { PluginContext, SceneEditorPlugin } from "../../plugins/plugin";
import type { RuntimeContract } from "../../runtime/runtime-contract";
import { isThreePluginHost, type ThreePluginHost } from "./three-plugin-host";

export interface AnnotationPluginOptions {
  /** Plugin id override. @default "annotations" */
  id?: string;
  /** Default 3D pin color. @default 0x6366f1 */
  color?: number;
  /** 3D pin sphere radius in world units (`0` disables 3D pin geometry). @default 0.05 */
  pinRadius?: number;
}

export interface AnnotationInput {
  id?: string;
  position: Vec3;
  normal?: Vec3;
  title: string;
  body?: string;
  color?: number;
  visible?: boolean;
}

export interface AnnotationRecord {
  readonly id: string;
  readonly position: Vec3;
  readonly normal?: Vec3;
  readonly title: string;
  readonly body?: string;
  readonly color: number;
  readonly visible: boolean;
}

export interface ProjectedAnnotation extends AnnotationRecord {
  readonly screenX: number;
  readonly screenY: number;
  readonly inFront: boolean;
  readonly facingCamera: boolean;
}

export interface AnnotationPlugin extends SceneEditorPlugin {
  /** Add a 3D-anchored annotation pin. */
  add(input: AnnotationInput): AnnotationRecord;
  /**
   * Raycast a surface hit + normal under `(clientX, clientY)` and place a new
   * annotation there. Returns `null` if the click missed all meshes.
   */
  addFromClientPoint(
    clientX: number,
    clientY: number,
    data: { id?: string; title: string; body?: string; color?: number; visible?: boolean },
  ): AnnotationRecord | null;
  /** Update an existing annotation's title, body, position, or visibility. */
  update(id: string, patch: Partial<Omit<AnnotationInput, "id">>): AnnotationRecord | null;
  /** Remove an annotation by id. */
  remove(id: string): boolean;
  /** Remove all annotations. */
  clear(): void;
  /** Return all stored annotations. */
  list(): AnnotationRecord[];
  /**
   * Project all visible annotations into canvas-local CSS pixels so any host UI
   * (React/Vue/Vanilla) can render styled callout cards without SDK-owned CSS.
   */
  getProjected(): ProjectedAnnotation[];
}

/**
 * 3D annotation / callout pin plugin for `ThreeRuntime`.
 *
 * Keeps the SDK zero-CSS: renders optional lightweight 3D pin spheres and exposes
 * `getProjected()` so the host renders custom HTML cards in its own design system.
 */
export function createAnnotationPlugin(options: AnnotationPluginOptions = {}): AnnotationPlugin {
  const pluginId = options.id ?? "annotations";
  const defaultColor = options.color ?? 0x6366f1;
  const pinRadius = options.pinRadius ?? 0.05;

  let seq = 0;
  let contractRuntime: RuntimeContract | null = null;
  let threeRuntime: ThreePluginHost | null = null;
  let rootGroup: THREE.Group | null = null;
  const records = new Map<string, AnnotationRecord>();
  const pins = new Map<string, THREE.Mesh>();

  const disposePin = (mesh: THREE.Mesh): void => {
    mesh.geometry.dispose();
    const mat = mesh.material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else mat.dispose();
  };

  const syncPin = (record: AnnotationRecord): void => {
    if (!rootGroup || pinRadius <= 0) return;
    const existing = pins.get(record.id);
    if (existing) {
      rootGroup.remove(existing);
      disposePin(existing);
      pins.delete(record.id);
    }
    if (!record.visible) return;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(pinRadius, 12, 12),
      new THREE.MeshBasicMaterial({ color: record.color }),
    );
    mesh.name = `annotation:${record.id}`;
    mesh.position.set(record.position[0], record.position[1], record.position[2]);
    rootGroup.add(mesh);
    pins.set(record.id, mesh);
  };

  const clearPins = (): void => {
    for (const mesh of pins.values()) {
      rootGroup?.remove(mesh);
      disposePin(mesh);
    }
    pins.clear();
  };

  return {
    id: pluginId,
    install(context: PluginContext): void {
      contractRuntime = context.runtime;
      if (isThreePluginHost(context.runtime)) {
        const rt = context.runtime;
        threeRuntime = rt;
        rootGroup = new THREE.Group();
        rootGroup.name = "__scenio_annotations__";
        rt.scene.add(rootGroup);
        for (const rec of records.values()) syncPin(rec);
        rt.render?.();
      }
      context.addDisposer(() => {
        clearPins();
        if (rootGroup && threeRuntime) threeRuntime.scene.remove(rootGroup);
        rootGroup = null;
        threeRuntime?.render?.();
        threeRuntime = null;
        contractRuntime = null;
      });
    },
    add(input: AnnotationInput): AnnotationRecord {
      const id = input.id ?? `ann-${++seq}`;
      const record: AnnotationRecord = {
        id,
        position: [input.position[0], input.position[1], input.position[2]],
        ...(input.normal ? { normal: [input.normal[0], input.normal[1], input.normal[2]] as Vec3 } : {}),
        title: input.title,
        ...(input.body !== undefined ? { body: input.body } : {}),
        color: input.color ?? defaultColor,
        visible: input.visible ?? true,
      };
      records.set(id, record);
      syncPin(record);
      threeRuntime?.render?.();
      return record;
    },
    addFromClientPoint(
      clientX: number,
      clientY: number,
      data: { id?: string; title: string; body?: string; color?: number; visible?: boolean },
    ): AnnotationRecord | null {
      const hit = contractRuntime?.positionAndNormalFromPoint?.(clientX, clientY);
      if (!hit) return null;
      return this.add({
        ...data,
        position: [hit.position[0], hit.position[1], hit.position[2]],
        normal: [hit.normal[0], hit.normal[1], hit.normal[2]],
      });
    },
    update(id: string, patch: Partial<Omit<AnnotationInput, "id">>): AnnotationRecord | null {
      const prev = records.get(id);
      if (!prev) return null;
      const next: AnnotationRecord = {
        id: prev.id,
        position: patch.position
          ? [patch.position[0], patch.position[1], patch.position[2]]
          : prev.position,
        ...(patch.normal
          ? { normal: [patch.normal[0], patch.normal[1], patch.normal[2]] as Vec3 }
          : prev.normal
            ? { normal: prev.normal }
            : {}),
        title: patch.title ?? prev.title,
        ...(patch.body !== undefined
          ? { body: patch.body }
          : prev.body !== undefined
            ? { body: prev.body }
            : {}),
        color: patch.color ?? prev.color,
        visible: patch.visible ?? prev.visible,
      };
      records.set(id, next);
      syncPin(next);
      threeRuntime?.render?.();
      return next;
    },
    remove(id: string): boolean {
      const existed = records.delete(id);
      const pin = pins.get(id);
      if (pin) {
        rootGroup?.remove(pin);
        disposePin(pin);
        pins.delete(id);
        threeRuntime?.render?.();
      }
      return existed;
    },
    clear(): void {
      records.clear();
      clearPins();
      threeRuntime?.render?.();
    },
    list(): AnnotationRecord[] {
      return [...records.values()];
    },
    getProjected(): ProjectedAnnotation[] {
      const rt = contractRuntime;
      const out: ProjectedAnnotation[] = [];
      for (const rec of records.values()) {
        if (!rec.visible) continue;
        if (rt?.projectHotspot && rec.normal) {
          const p = rt.projectHotspot(rec.position, rec.normal);
          out.push({
            ...rec,
            screenX: p.x,
            screenY: p.y,
            inFront: p.visible,
            facingCamera: p.facingCamera,
          });
        } else if (rt?.projectPoint) {
          const p = rt.projectPoint(rec.position);
          out.push({
            ...rec,
            screenX: p.x,
            screenY: p.y,
            inFront: p.visible,
            facingCamera: true,
          });
        } else {
          out.push({ ...rec, screenX: 0, screenY: 0, inFront: false, facingCamera: false });
        }
      }
      return out;
    },
  };
}
