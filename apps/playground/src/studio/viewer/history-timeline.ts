/**
 * Scope tag for a transaction on the unified host history timeline (A8).
 *
 * - `"document"`: SDK document commands (gated to `mode === "editor"`).
 * - `"presentation"`: Q2 preview-only viewer settings (display, explode, exposure...).
 * - `"camera"`: Q1 viewport view transitions (camera orbit, backdrop, grid, lights).
 */
export type HistoryScope = "document" | "presentation" | "camera";

export type ScopePredicate = (scope: HistoryScope) => boolean;

/**
 * One reversible operation recorded on {@link UnifiedHistoryTimeline}.
 *
 * Unlike parallel per-domain stacks merged by wall-clock timestamps, every
 * undoable source adapts to this uniform contract and shares one linear order.
 */
export interface HistoryTransaction {
  readonly scope: HistoryScope;
  /** Consecutive transactions with the same mergeKey within `mergeWindowMs` may coalesce. */
  readonly mergeKey?: string;
  /** Timestamp in ms (defaults to `Date.now()` when pushed). */
  timestamp: number;
  undo(): void;
  redo(): void;
  /** Absorb `next` into `this` (preserving the original `from` while updating `to`). */
  mergeWith?(next: HistoryTransaction): boolean;
}

export interface UnifiedHistoryTimelineOptions {
  /** Maximum retained transactions before oldest entries drop (default 100). */
  maxEntries?: number;
  /** Sliding merge window in ms for matching `mergeKey` entries (default 400). */
  mergeWindowMs?: number;
  /** Injectable clock for deterministic unit tests (default `performance.now` / `Date.now`). */
  now?: () => number;
}

interface TimelineSlot {
  tx: HistoryTransaction;
  applied: boolean;
}

const DEFAULT_MAX_ENTRIES = 100;
const DEFAULT_MERGE_WINDOW_MS = 400;

function defaultNow(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/**
 * Single linear undo/redo timeline across document commands, presentation
 * settings, and camera/view poses.
 *
 * - When every scope is permitted (`editor` mode), undo/redo walks the exact
 *   chronological order with zero timestamp guesswork.
 * - When a scope is filtered out (e.g. `"document"` blocked in `viewer` mode),
 *   entries of that scope remain intact while orthogonal scopes stay undoable,
 *   and re-entering `editor` mode immediately restores access to them.
 */
export class UnifiedHistoryTimeline {
  readonly #maxEntries: number;
  readonly #mergeWindowMs: number;
  readonly #now: () => number;

  #slots: TimelineSlot[] = [];
  /** Most recently undone slots in LIFO order so redo replays exact reverse undo order. */
  #undone: TimelineSlot[] = [];

  constructor(options: UnifiedHistoryTimelineOptions = {}) {
    this.#maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
    this.#mergeWindowMs = Math.max(0, options.mergeWindowMs ?? DEFAULT_MERGE_WINDOW_MS);
    this.#now = options.now ?? defaultNow;
  }

  get size(): number {
    return this.#slots.length;
  }

  /** Record a new already-applied transaction, truncating any undone tail. */
  push(tx: HistoryTransaction): void {
    // New work invalidates any undone branch.
    if (this.#undone.length > 0) {
      this.#slots = this.#slots.filter((slot) => slot.applied);
      this.#undone = [];
    }

    const now = Number.isFinite(tx.timestamp) ? tx.timestamp : this.#now();
    tx.timestamp = now;

    const top = this.#slots[this.#slots.length - 1];
    if (
      top &&
      top.applied &&
      top.tx.scope === tx.scope &&
      top.tx.mergeKey !== undefined &&
      top.tx.mergeKey === tx.mergeKey &&
      now - top.tx.timestamp <= this.#mergeWindowMs &&
      top.tx.mergeWith?.(tx) === true
    ) {
      top.tx.timestamp = now;
      return;
    }

    this.#slots.push({ tx, applied: true });
    while (this.#slots.length > this.#maxEntries) {
      this.#slots.shift();
    }
  }

  canUndo(isAllowed: ScopePredicate = () => true): boolean {
    return this.#findLastAppliedIndex(isAllowed) >= 0;
  }

  canRedo(isAllowed: ScopePredicate = () => true): boolean {
    return this.#findLastUndoneIndex(isAllowed) >= 0;
  }

  undo(isAllowed: ScopePredicate = () => true): HistoryScope | null {
    const index = this.#findLastAppliedIndex(isAllowed);
    if (index < 0) return null;
    const slot = this.#slots[index]!;
    slot.tx.undo();
    slot.applied = false;
    this.#undone.push(slot);
    return slot.tx.scope;
  }

  redo(isAllowed: ScopePredicate = () => true): HistoryScope | null {
    const undoneIndex = this.#findLastUndoneIndex(isAllowed);
    if (undoneIndex < 0) return null;
    const [slot] = this.#undone.splice(undoneIndex, 1);
    if (!slot) return null;
    slot.tx.redo();
    slot.applied = true;
    return slot.tx.scope;
  }

  /** Remove all entries (e.g. on document load). */
  clear(scope?: HistoryScope): void {
    if (scope === undefined) {
      this.#slots = [];
      this.#undone = [];
      return;
    }
    this.#slots = this.#slots.filter((slot) => slot.tx.scope !== scope);
    this.#undone = this.#undone.filter((slot) => slot.tx.scope !== scope);
  }

  #findLastAppliedIndex(isAllowed: ScopePredicate): number {
    for (let i = this.#slots.length - 1; i >= 0; i--) {
      const slot = this.#slots[i]!;
      if (slot.applied && isAllowed(slot.tx.scope)) return i;
    }
    return -1;
  }

  #findLastUndoneIndex(isAllowed: ScopePredicate): number {
    for (let i = this.#undone.length - 1; i >= 0; i--) {
      const slot = this.#undone[i]!;
      if (!slot.applied && isAllowed(slot.tx.scope)) return i;
    }
    return -1;
  }
}
