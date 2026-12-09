import type { SceneObjectDTO } from "./schema";
import { SceneEditorError, SceneErrorCode } from "../events/errors";

/**
 * Parent-chain integrity for stable IDs (stage 2):
 * - unique ids
 * - parentId must reference an existing object
 * - no self-parenting
 * - no cycles
 */
export function validateHierarchy(objects: readonly SceneObjectDTO[]): void {
  const byId = new Map<string, SceneObjectDTO>();
  for (const o of objects) {
    if (byId.has(o.id)) {
      throw new SceneEditorError(
        SceneErrorCode.Validation,
        `Duplicate object id: ${o.id}`,
        { detail: { duplicateId: o.id } },
      );
    }
    byId.set(o.id, o);
  }

  for (const o of objects) {
    if (o.parentId === undefined) continue;
    if (o.parentId === o.id) {
      throw new SceneEditorError(
        SceneErrorCode.Validation,
        `Object ${o.id} cannot be its own parentId`,
        { detail: { id: o.id } },
      );
    }
    if (!byId.has(o.parentId)) {
      throw new SceneEditorError(
        SceneErrorCode.Validation,
        `Object ${o.id} references missing parentId: ${o.parentId}`,
        { detail: { id: o.id, parentId: o.parentId } },
      );
    }
  }

  // 3-state cycle detection (O(N)): 1 = visiting (on current path), 2 = verified acyclic.
  const state = new Map<string, 1 | 2>();
  const path: string[] = [];
  for (const start of byId.keys()) {
    if (state.get(start) === 2) continue;
    path.length = 0;
    let current: string | undefined = start;
    while (current !== undefined) {
      const mark = state.get(current);
      if (mark === 2) break;
      if (mark === 1) {
        throw new SceneEditorError(
          SceneErrorCode.Validation,
          `Parent cycle detected at object: ${current}`,
          { detail: { id: current } },
        );
      }
      state.set(current, 1);
      path.push(current);
      const parentObj = byId.get(current);
      const parentId = parentObj?.parentId;
      current = parentId !== undefined && byId.has(parentId) ? parentId : undefined;
    }
    for (const id of path) state.set(id, 2);
  }
}
