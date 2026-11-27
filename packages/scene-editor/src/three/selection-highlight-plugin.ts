import * as THREE from "three";
import type { PluginContext, SceneEditorPlugin } from "../plugins/plugin";

export interface SelectionHighlightOptions {
  /** Box-helper line color (CSS hex string or numeric). @default 0x3fb56f */
  color?: number | string;
}

/**
 * Example plugin: wraps selected objects in a `BoxHelper` outline.
 *
 * Uses `BoxHelper` instead of mutating `material.emissive` so:
 * - Shared asset materials are never touched (no pollution across instances).
 * - Works on any material type (MeshBasicMaterial, unlit, etc.).
 * - Correctly handles multi-mesh hierarchies — the helper wraps the AABB of
 *   the whole subtree, not individual child meshes.
 *
 * Demonstrates `install(context)` + event subscription + disposer cleanup.
 */
export function createSelectionHighlightPlugin(
  options: SelectionHighlightOptions = {},
): SceneEditorPlugin {
  const color = options.color ?? 0x3fb56f;

  return {
    id: "selection-highlight",
    install(context: PluginContext) {
      const runtime = context.runtime as {
        getObjectById?: (id: string) => THREE.Object3D | undefined;
        scene?: THREE.Scene;
      };
      if (!runtime.getObjectById || !runtime.scene) return; // non-three runtime: no-op

      const scene = runtime.scene;
      /** Active helpers, keyed by selected object id. */
      const helpers = new Map<string, THREE.BoxHelper>();

      const clear = (): void => {
        for (const helper of helpers.values()) {
          scene.remove(helper);
          helper.dispose();
        }
        helpers.clear();
      };

      const highlight = (ids: readonly string[]): void => {
        clear();
        for (const id of ids) {
          const obj = runtime.getObjectById!(id);
          if (!obj) continue;
          const helper = new THREE.BoxHelper(obj, color);
          // Keep the helper in sync with animated / transformed objects.
          // `update()` is called once here; for static objects this is enough.
          helper.update();
          scene.add(helper);
          helpers.set(id, helper);
        }
      };

      const offSelection = context.on("selection-change", (payload) => {
        highlight(payload.ids);
      });
      const offTransform = context.on("transform-commit", (payload) => {
        helpers.get(payload.id)?.update();
      });
      const offBatchTransform = context.on("batch-transform-commit", (payload) => {
        for (const item of payload.transforms) {
          helpers.get(item.id)?.update();
        }
      });
      context.addDisposer(() => {
        offSelection();
        offTransform();
        offBatchTransform();
        clear();
      });
    },
  };
}
