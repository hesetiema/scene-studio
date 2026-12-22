export interface Command {
  readonly label: string;
  execute(): void;
  undo(): void;
  /**
   * Absorb `next` into this command (already executed) instead of pushing it.
   *
   * This is what keeps a material slider drag from spending 40 undo steps on one
   * gesture: each tick is a real command, but consecutive writes to the same
   * object collapse into the first one, which keeps its original `from`.
   *
   * Return `true` when `next` was absorbed.
   */
  mergeWith?(next: Command): boolean;
}

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
  lastCommand?: string;
}

/**
 * Snapshot returned by {@link CommandHistory.beginTransaction} for
 * {@link CommandHistory.rollbackTransaction}. Opaque to callers.
 */
export interface HistoryCheckpoint {
  readonly undoDepth: number;
  readonly redoStack: readonly Command[];
  readonly cleanIndex: number;
  readonly externalDirty: boolean;
  readonly lastCommand: string | undefined;
}

export class CommandHistory {
  #undoStack: Command[] = [];
  #redoStack: Command[] = [];
  /** Depth of undoStack at the last clean point (save/load). */
  #cleanIndex = 0;
  /** True when state changed outside the command stack (e.g. camera, D22). */
  #externalDirty = false;
  #lastCommand: string | undefined;
  /**
   * Undo-stack depth sealed by an open transaction, or null when none is open.
   * Commands executed inside a transaction may merge with each other, but never
   * with a command that was already on the stack: absorbing into a pre-scope
   * command would mutate history the rollback is not allowed to undo.
   */
  #txBarrier: number | null = null;

  constructor(private readonly onChange?: (state: HistoryState) => void) {}

  get canUndo(): boolean {
    return this.#undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.#redoStack.length > 0;
  }

  get dirty(): boolean {
    return this.#externalDirty || this.#undoStack.length !== this.#cleanIndex;
  }

  /**
   * Raise or lower the "changed outside the command stack" flag (view edits, D22).
   *
   * Deliberately not a one-way latch: a view change has no undo step, so the only
   * way a host can take it back is by restoring the saved pose itself. Latching
   * on the first write made `dirty` a lie after such an undo — the footer kept
   * reporting unsaved work on a document identical to the server's copy. Clearing
   * is safe because it is the caller's comparison that decides, and a false
   * negative just leaves the document dirty.
   */
  setExternalDirty(dirty: boolean): void {
    if (this.#externalDirty === dirty) return;
    this.#externalDirty = dirty;
    this.#notify();
  }

  /** Mark dirty from a non-command change (camera/lights/environment, D22). */
  markDirty(): void {
    this.setExternalDirty(true);
  }

  execute(command: Command): void {
    // If the clean point lived in the redo branch we are about to discard,
    // invalidate it so a new command at the same depth is still dirty.
    if (this.#cleanIndex > this.#undoStack.length) {
      this.#cleanIndex = -1;
    }

    // Apply first: a merge still has to reach the runtime and the document.
    command.execute();

    const top = this.#undoStack[this.#undoStack.length - 1];
    // Never merge across a save point: merging into the saved command would
    // keep `#undoStack.length === #cleanIndex` (`dirty === false`) and make
    // undo skip past the saved state.
    const atScopeStart = this.#txBarrier !== null && this.#undoStack.length === this.#txBarrier;
    if (
      !atScopeStart &&
      this.#undoStack.length !== this.#cleanIndex &&
      top !== undefined &&
      top !== command &&
      top.mergeWith?.(command) === true
    ) {
      // The absorbed command is now redundant — the top command owns both ends.
      this.#redoStack = [];
      this.#lastCommand = command.label;
      this.#notify();
      return;
    }

    this.#undoStack.push(command);
    this.#redoStack = [];
    this.#lastCommand = command.label;
    this.#notify();
  }

  undo(): boolean {
    const command = this.#undoStack.pop();
    if (!command) return false;
    command.undo();
    this.#redoStack.push(command);
    this.#lastCommand = command.label;
    this.#notify();
    return true;
  }

  redo(): boolean {
    const command = this.#redoStack.pop();
    if (!command) return false;
    command.execute();
    this.#undoStack.push(command);
    this.#lastCommand = command.label;
    this.#notify();
    return true;
  }

  /**
   * Open an atomic scope over history and return its checkpoint.
   *
   * Commands executed after this call never merge with commands that were
   * already on the undo stack; `rollbackTransaction(checkpoint)` undoes every
   * command added in the scope (including commands merged with each other
   * inside it) and restores the redo stack, clean pointer, dirty flag and
   * `lastCommand` exactly as they were.
   */
  beginTransaction(): HistoryCheckpoint {
    if (this.#txBarrier !== null) {
      throw new Error("CommandHistory: nested transactions are not supported");
    }
    this.#txBarrier = this.#undoStack.length;
    return {
      undoDepth: this.#undoStack.length,
      redoStack: [...this.#redoStack],
      cleanIndex: this.#cleanIndex,
      externalDirty: this.#externalDirty,
      lastCommand: this.#lastCommand,
    };
  }

  /** Close a transaction scope without rolling back its commands. */
  commitTransaction(): void {
    this.#txBarrier = null;
  }

  /**
   * Undo everything added since `checkpoint` and restore the history metadata
   * captured at `beginTransaction()`. Commands that existed before the scope
   * are never touched (the barrier prevented merging into them).
   */
  rollbackTransaction(checkpoint: HistoryCheckpoint): void {
    while (this.#undoStack.length > checkpoint.undoDepth) {
      const command = this.#undoStack.pop();
      if (!command) break;
      command.undo();
    }
    this.#redoStack = [...checkpoint.redoStack];
    this.#cleanIndex = checkpoint.cleanIndex;
    this.#externalDirty = checkpoint.externalDirty;
    this.#lastCommand = checkpoint.lastCommand;
    this.#txBarrier = null;
    this.#notify();
  }

  /** Anchor the clean point at the current undo depth (after host save). */
  markClean(): void {
    this.#externalDirty = false;
    this.#cleanIndex = this.#undoStack.length;
    this.#notify();
  }

  clear(): void {
    this.#undoStack = [];
    this.#redoStack = [];
    this.#cleanIndex = 0;
    this.#externalDirty = false;
    this.#lastCommand = undefined;
    this.#notify();
  }

  #notify(): void {
    if (!this.onChange) return;
    const state: HistoryState = {
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      dirty: this.dirty,
    };
    if (this.#lastCommand !== undefined) {
      state.lastCommand = this.#lastCommand;
    }
    this.onChange(state);
  }
}
