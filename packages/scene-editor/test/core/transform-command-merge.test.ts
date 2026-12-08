import { describe, expect, it, vi } from "vitest";
import { CommandHistory } from "../../src/core/history/command-history";
import { TransformCommand } from "../../src/core/commands/transform-command";
import { BatchTransformCommand } from "../../src/core/commands/batch-transform-command";
import type { Transform } from "../../src/core/document/schema";

function t(x: number): Transform {
  return { position: [x, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
}

function makeApply() {
  const positions: number[] = [];
  const apply = vi.fn((id: string, transform: Transform) => {
    positions.push(transform.position[0]);
  });
  return { apply, positions };
}

describe("TransformCommand.mergeWith", () => {
  it("consecutive transforms on the same object within the window collapse", () => {
    const { apply, positions } = makeApply();
    const history = new CommandHistory();

    const cmd1 = new TransformCommand("obj", t(0), t(1), apply, Date.now());
    history.execute(cmd1);
    const cmd2 = new TransformCommand("obj", t(1), t(2), apply, Date.now() + 100);
    history.execute(cmd2);

    // Both execute() calls ran.
    expect(positions).toEqual([1, 2]);
    // But only one undo step exists: undo should revert to 0 (cmd1.from).
    expect(history.canUndo).toBe(true);
    history.undo();
    // apply called with t(0) on undo.
    expect(positions).toEqual([1, 2, 0]);
    expect(history.canUndo).toBe(false);
  });

  it("transforms on different objects do NOT merge", () => {
    const { apply } = makeApply();
    const history = new CommandHistory();

    history.execute(new TransformCommand("obj-a", t(0), t(1), apply, Date.now()));
    history.execute(new TransformCommand("obj-b", t(0), t(2), apply, Date.now() + 50));

    // Two separate undo steps.
    expect(history.canUndo).toBe(true);
    history.undo();
    expect(history.canUndo).toBe(true);
    history.undo();
    expect(history.canUndo).toBe(false);
  });

  it("transforms outside the merge window create separate undo steps", () => {
    const { apply } = makeApply();
    const history = new CommandHistory();

    // 600 ms apart → beyond the 500 ms window.
    history.execute(new TransformCommand("obj", t(0), t(1), apply, 1000));
    history.execute(new TransformCommand("obj", t(1), t(2), apply, 1600));

    expect(history.canUndo).toBe(true);
    history.undo();
    expect(history.canUndo).toBe(true); // first step still present
    history.undo();
    expect(history.canUndo).toBe(false);
  });
});

describe("BatchTransformCommand.mergeWith", () => {
  it("collapses consecutive batch transforms for the same object set within the window", () => {
    const applied = new Map<string, number>();
    const apply = vi.fn((id: string, transform: Transform) => {
      applied.set(id, transform.position[0]);
    });
    const history = new CommandHistory();

    history.execute(
      new BatchTransformCommand(
        [
          { objectId: "a", from: t(0), to: t(1) },
          { objectId: "b", from: t(10), to: t(11) },
        ],
        apply,
        1000,
      ),
    );
    // Different entry order, same set, within 500ms window.
    history.execute(
      new BatchTransformCommand(
        [
          { objectId: "b", from: t(11), to: t(15) },
          { objectId: "a", from: t(1), to: t(5) },
        ],
        apply,
        1200,
      ),
    );

    expect(applied.get("a")).toBe(5);
    expect(applied.get("b")).toBe(15);

    // One undo restores both objects to their original `from`.
    expect(history.undo()).toBe(true);
    expect(applied.get("a")).toBe(0);
    expect(applied.get("b")).toBe(10);
    expect(history.canUndo).toBe(false);

    // Redo replays the final merged `to`.
    expect(history.redo()).toBe(true);
    expect(applied.get("a")).toBe(5);
    expect(applied.get("b")).toBe(15);
  });

  it("does not merge when the target object set differs or outside the window", () => {
    const apply = vi.fn();
    const history = new CommandHistory();

    history.execute(
      new BatchTransformCommand(
        [
          { objectId: "a", from: t(0), to: t(1) },
          { objectId: "b", from: t(0), to: t(1) },
        ],
        apply,
        1000,
      ),
    );
    // Different target set.
    history.execute(
      new BatchTransformCommand(
        [
          { objectId: "a", from: t(1), to: t(2) },
          { objectId: "c", from: t(0), to: t(1) },
        ],
        apply,
        1100,
      ),
    );
    // Same set as previous, but outside the 500ms window.
    history.execute(
      new BatchTransformCommand(
        [
          { objectId: "a", from: t(2), to: t(3) },
          { objectId: "c", from: t(1), to: t(2) },
        ],
        apply,
        1700,
      ),
    );

    expect(history.undo()).toBe(true);
    expect(history.undo()).toBe(true);
    expect(history.undo()).toBe(true);
    expect(history.canUndo).toBe(false);
  });
});
