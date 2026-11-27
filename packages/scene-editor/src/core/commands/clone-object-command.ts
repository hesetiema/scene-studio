import type { Command } from "../history/command-history";
import type { SceneObjectDTO } from "../document/schema";
import type { ObjectCommandOps } from "./object-command-ops";

/**
 * Duplicate an object and its whole subtree as **one** undoable step.
 *
 * The clones are contiguous in the document and arrive in root-first order, so
 * `index + offset` is the final position of each: mounting them in that order
 * is also what lets a child attach to a parent that is already live. Like
 * `AddObjectCommand`, the controller mounts before executing (an asset-backed
 * clone must exist before the document references it), and `#mounted` flips
 * back on undo so a redo mounts again.
 */
export class CloneObjectCommand implements Command {
  readonly label = "clone-object";
  #mounted: boolean;

  constructor(
    readonly dtos: readonly SceneObjectDTO[],
    readonly index: number,
    private readonly ops: ObjectCommandOps,
    options: { mounted?: boolean } = {},
  ) {
    this.#mounted = options.mounted ?? false;
  }

  execute(): void {
    if (!this.#mounted) {
      // Root before children: a child with a `parentId` that is not mounted yet
      // would be promoted to the scene root instead of attaching.
      for (const dto of this.dtos) this.ops.mount(dto);
      this.#mounted = true;
    }
    this.dtos.forEach((dto, offset) => this.ops.insert(dto, this.index + offset));
  }

  undo(): void {
    // Descending so a parent never leaves while its children are still live.
    for (let i = this.dtos.length - 1; i >= 0; i -= 1) {
      const dto = this.dtos[i]!;
      this.ops.unmount(dto.id);
      this.ops.remove(dto.id);
    }
    this.#mounted = false;
  }
}
