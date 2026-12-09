import type { Command } from "../history/command-history";
import type { Transform } from "../document/schema";

/** Time window in ms within which consecutive batch transforms on the same objects merge. */
const MERGE_WINDOW_MS = 500;

export interface BatchTransformEntry {
  readonly objectId: string;
  readonly from: Transform;
  to: Transform;
}

/**
 * One completed multi-select drag = one undoable command moving all
 * participating objects together.
 */
export class BatchTransformCommand implements Command {
  readonly label = "transform";
  readonly entries: readonly BatchTransformEntry[];
  private lastMergedAt: number;

  constructor(
    entries: readonly BatchTransformEntry[],
    private readonly apply: (id: string, t: Transform) => void,
    createdAt?: number,
  ) {
    this.entries = entries.map((entry) => ({ ...entry }));
    this.lastMergedAt = createdAt ?? Date.now();
  }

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

  /**
   * Absorb a consecutive batch transform targeting the exact same object set
   * within the merge window, preserving every original `from` while updating
   * each `to` to its latest target.
   */
  mergeWith(next: Command): boolean {
    if (!(next instanceof BatchTransformCommand)) return false;
    if (next.entries.length !== this.entries.length) return false;
    if (next.lastMergedAt - this.lastMergedAt > MERGE_WINDOW_MS) return false;

    const nextById = new Map<string, Transform>();
    for (const entry of next.entries) {
      nextById.set(entry.objectId, entry.to);
    }
    if (nextById.size !== this.entries.length) return false;
    for (const entry of this.entries) {
      if (!nextById.has(entry.objectId)) return false;
    }

    for (const entry of this.entries) {
      entry.to = nextById.get(entry.objectId)!;
    }
    this.lastMergedAt = next.lastMergedAt;
    return true;
  }
}
