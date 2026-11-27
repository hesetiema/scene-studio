import type { Command } from "../history/command-history";
import type { Transform } from "../../runtime/runtime-contract";

export interface BatchTransformEntry {
  readonly objectId: string;
  readonly from: Transform;
  readonly to: Transform;
}

/**
 * One completed multi-select drag = one undoable command moving all
 * participating objects together.
 */
export class BatchTransformCommand implements Command {
  readonly label = "transform";

  constructor(
    readonly entries: readonly BatchTransformEntry[],
    private readonly apply: (id: string, t: Transform) => void,
  ) {}

  execute(): void {
    for (const entry of this.entries) {
      this.apply(entry.objectId, entry.to);
    }
  }

  undo(): void {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i]!;
      this.apply(entry.objectId, entry.from);
    }
  }
}
