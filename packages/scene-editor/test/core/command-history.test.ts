import { describe, expect, it, vi } from "vitest";
import { CommandHistory } from "../../src/core/history/command-history";
import { TransformCommand } from "../../src/core/commands/transform-command";
import type { Transform } from "../../src/runtime/runtime-contract";

const t0: Transform = {
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
};
const t1: Transform = {
  position: [1, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
};

describe("TransformCommand", () => {
  it("applies target on execute and previous on undo", () => {
    let current = t0;
    const apply = vi.fn((_id: string, t: Transform) => {
      current = t;
    });
    const cmd = new TransformCommand("obj-1", t0, t1, apply);
    cmd.execute();
    expect(current).toBe(t1);
    cmd.undo();
    expect(current).toBe(t0);
  });
});

describe("CommandHistory", () => {
  it("executes, undoes and redoes in order", () => {
    const history = new CommandHistory();
    let value = 0;
    const make = (n: number) => ({
      label: `set-${n}`,
      execute: () => {
        value = n;
      },
      undo: () => {
        value = n - 1;
      },
    });
    history.execute(make(1));
    history.execute(make(2));
    expect(value).toBe(2);
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    history.undo();
    expect(value).toBe(1);
    expect(history.canRedo).toBe(true);
    history.redo();
    expect(value).toBe(2);
  });

  it("clears redo stack on new execute", () => {
    const history = new CommandHistory();
    const noop = { label: "noop", execute: () => {}, undo: () => {} };
    history.execute(noop);
    history.undo();
    expect(history.canRedo).toBe(true);
    history.execute(noop);
    expect(history.canRedo).toBe(false);
  });

  it("tracks dirty until markClean; clear resets stacks and dirty", () => {
    const history = new CommandHistory();
    const noop = { label: "noop", execute: () => {}, undo: () => {} };
    expect(history.dirty).toBe(false);
    history.execute(noop);
    expect(history.dirty).toBe(true);
    history.markClean();
    expect(history.dirty).toBe(false);
    history.execute(noop);
    history.clear();
    expect(history.canUndo).toBe(false);
    expect(history.dirty).toBe(false);
  });

  it("notifies listener with state after each mutation", () => {
    const onChange = vi.fn();
    const history = new CommandHistory(onChange);
    const noop = { label: "noop", execute: () => {}, undo: () => {} };
    history.execute(noop);
    expect(onChange).toHaveBeenCalledWith({
      canUndo: true,
      canRedo: false,
      dirty: true,
      lastCommand: "noop",
    });
  });
});

describe("CommandHistory view dirty (D22)", () => {
  it("markDirty raises dirty without touching the undo stack", () => {
    const history = new CommandHistory();
    expect(history.dirty).toBe(false);
    history.markDirty();
    expect(history.dirty).toBe(true);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
  });

  it("markClean and clear both reset the external dirty flag", () => {
    const history = new CommandHistory();
    history.markDirty();
    history.markClean();
    expect(history.dirty).toBe(false);

    history.markDirty();
    history.clear();
    expect(history.dirty).toBe(false);
  });

  it("a view dirty flag survives undo/redo bookkeeping", () => {
    const history = new CommandHistory();
    history.markDirty();
    expect(history.undo()).toBe(false);
    expect(history.redo()).toBe(false);
    expect(history.dirty).toBe(true);
  });

  it("markDirty is idempotent and notifies only once", () => {
    const onChange = vi.fn();
    const history = new CommandHistory(onChange);
    history.markDirty();
    history.markDirty();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("setExternalDirty lowers the flag again — a view change is not a one-way latch", () => {
    const history = new CommandHistory();
    history.setExternalDirty(true);
    expect(history.dirty).toBe(true);
    history.setExternalDirty(false);
    expect(history.dirty).toBe(false);
    expect(history.canUndo).toBe(false);
  });

  it("setExternalDirty notifies on each crossing only", () => {
    const onChange = vi.fn();
    const history = new CommandHistory(onChange);
    history.setExternalDirty(true);
    history.setExternalDirty(true);
    history.setExternalDirty(false);
    history.setExternalDirty(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("a lowered view flag does not hide a pending command", () => {
    const history = new CommandHistory();
    history.execute({ label: "a", execute: () => {}, undo: () => {} });
    history.setExternalDirty(true);
    expect(history.dirty).toBe(true);
    history.setExternalDirty(false);
    // The view is back to the saved one, but the command still is not.
    expect(history.dirty).toBe(true);
  });
});

describe("CommandHistory transactions", () => {
  it("rolls back commands added in scope and restores clean/dirty metadata", () => {
    const history = new CommandHistory();
    const log: string[] = [];
    const make = (label: string): { label: string; execute: () => void; undo: () => void } => ({
      label,
      execute: () => log.push(`+${label}`),
      undo: () => log.push(`-${label}`),
    });

    history.execute(make("a"));
    history.markClean();
    const checkpoint = history.beginTransaction();
    history.execute(make("b"));
    history.execute(make("c"));
    expect(history.canUndo).toBe(true);
    expect(history.dirty).toBe(true);

    history.rollbackTransaction(checkpoint);
    expect(log).toEqual(["+a", "+b", "+c", "-c", "-b"]);
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    expect(history.dirty).toBe(false);
  });

  it("blocks merging into a pre-scope command but still merges inside the scope", () => {
    const applied: number[] = [];
    const apply = (_id: string, t: Transform) => {
      applied.push(t.position[0]);
    };
    const t = (x: number): Transform => ({
      position: [x, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    });
    const history = new CommandHistory();
    history.execute(new TransformCommand("o", t(0), t(1), apply, 1000));

    const checkpoint = history.beginTransaction();
    history.execute(new TransformCommand("o", t(1), t(2), apply, 1100));
    history.execute(new TransformCommand("o", t(2), t(3), apply, 1200));

    history.rollbackTransaction(checkpoint);
    // Both in-scope transforms merged into one step and roll back to t(1) only.
    expect(applied).toEqual([1, 2, 3, 1]);
    expect(history.canUndo).toBe(true);
    // The pre-scope command still owns the original `from` (t(0)).
    history.undo();
    expect(applied).toEqual([1, 2, 3, 1, 0]);
    expect(history.canUndo).toBe(false);
  });

  it("commit keeps in-scope commands on the normal history stack", () => {
    const history = new CommandHistory();
    let value = 0;
    const make = (next: number) => ({
      label: "set",
      execute: () => {
        value = next;
      },
      undo: () => {
        value = 0;
      },
    });
    const checkpoint = history.beginTransaction();
    history.execute(make(5));
    history.commitTransaction();
    expect(value).toBe(5);
    expect(history.canUndo).toBe(true);
    expect(history.dirty).toBe(true);
    history.undo();
    expect(value).toBe(0);
    expect(checkpoint.undoDepth).toBe(0);
  });
});
