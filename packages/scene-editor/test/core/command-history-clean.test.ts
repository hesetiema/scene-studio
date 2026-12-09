import { describe, expect, it } from "vitest";
import { CommandHistory, type Command } from "../../src/core/history/command-history";

function cmd(label: string): Command {
  const log: string[] = [];
  return {
    label,
    execute: () => log.push(`+${label}`),
    undo: () => log.push(`-${label}`),
  };
}

describe("CommandHistory clean pointer", () => {
  it("dirty is false after clear; true after execute", () => {
    const h = new CommandHistory();
    expect(h.dirty).toBe(false);
    h.execute(cmd("a"));
    expect(h.dirty).toBe(true);
  });

  it("undo back to clean point clears dirty", () => {
    const h = new CommandHistory();
    h.execute(cmd("a"));
    expect(h.dirty).toBe(true);
    h.undo();
    expect(h.dirty).toBe(false);
  });

  it("undo past clean point (after save mid-stack) stays dirty", () => {
    const h = new CommandHistory();
    h.execute(cmd("a"));
    h.execute(cmd("b"));
    h.markClean(); // save after b
    expect(h.dirty).toBe(false);
    h.undo(); // back to a — still differs from saved
    expect(h.dirty).toBe(true);
    h.redo(); // back to b — matches saved again
    expect(h.dirty).toBe(false);
  });

  it("execute after undo clears redo and dirty relative to clean pointer", () => {
    const h = new CommandHistory();
    h.execute(cmd("a"));
    h.markClean();
    h.undo();
    expect(h.dirty).toBe(true);
    h.execute(cmd("c")); // replaces redo of a
    expect(h.canRedo).toBe(false);
    expect(h.dirty).toBe(true);
  });

  it("markClean after new edits re-anchors clean pointer", () => {
    const h = new CommandHistory();
    h.execute(cmd("a"));
    h.markClean();
    h.execute(cmd("b"));
    expect(h.dirty).toBe(true);
    h.markClean();
    h.undo();
    expect(h.dirty).toBe(true);
  });

  it("never merges a new command across a markClean() save point", () => {
    const h = new CommandHistory();
    let value = 0;
    const mergeable = (from: number, to: number) => {
      let end = to;
      return {
        label: "edit",
        execute() {
          value = end;
        },
        undo() {
          value = from;
        },
        mergeWith(next: { label: string }) {
          if (next.label !== "edit") return false;
          end = value;
          return true;
        },
      };
    };
    h.execute(mergeable(0, 1));
    h.markClean();
    expect(h.dirty).toBe(false);

    h.execute(mergeable(1, 2));
    expect(value).toBe(2);
    expect(h.dirty).toBe(true);

    // Undoing returns to the saved state (1), not skipping past it to 0.
    h.undo();
    expect(value).toBe(1);
    expect(h.dirty).toBe(false);
  });
});
