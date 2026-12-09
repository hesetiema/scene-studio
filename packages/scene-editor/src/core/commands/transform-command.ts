import type { Command } from "../history/command-history";
import type { Transform } from "../document/schema";

/** Time window in ms within which consecutive transform commands on the same object merge. */
const MERGE_WINDOW_MS = 500;

/** One completed drag = one command (old → new transform for a single object). */
export class TransformCommand implements Command {
  readonly label = "transform";

  /** Wall-clock time of the most recent transform absorbed into this command. */
  private lastMergedAt: number;

  constructor(
    readonly objectId: string,
    readonly from: Transform,
    public to: Transform,
    private readonly apply: (id: string, t: Transform) => void,
    createdAt?: number,
  ) {
    this.lastMergedAt = createdAt ?? Date.now();
  }

  execute(): void {
    this.apply(this.objectId, this.to);
  }

  undo(): void {
    this.apply(this.objectId, this.from);
  }

  /**
   * Absorb a consecutive transform on the same object into this command.
   *
   * Keeps the original `from` (the pre-drag position) while updating `to` to
   * the latest position, so the undo stack accumulates one entry per drag
   * gesture rather than one per animation frame.
   *
   * The merge is accepted only when both commands target the same object and
   * the new command was created within the merge window — avoiding silent
   * collapse of two intentionally separate edits.
   */
  mergeWith(next: Command): boolean {
    if (!(next instanceof TransformCommand)) return false;
    if (next.objectId !== this.objectId) return false;
    if (next.lastMergedAt - this.lastMergedAt > MERGE_WINDOW_MS) return false;
    // Update in place: `to` is the final destination; `from` stays put.
    this.to = next.to;
    this.lastMergedAt = next.lastMergedAt;
    return true;
  }
}
