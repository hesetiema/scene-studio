import { describe, expect, it, vi } from "vitest";
import { CommandHistory } from "../../src/core/history/command-history";
import { BatchTransformCommand } from "../../src/core/commands/batch-transform-command";
import { createSceneEditor } from "../../src/runtime/create-scene-editor";
import { FakeRuntime } from "../../src/runtime/fake-runtime";
import { createDefaultViewState } from "../../src/core/document/default-view";
import { SCHEMA_VERSION } from "../../src/core/document/schema";
import type { Transform } from "../../src/runtime/runtime-contract";

function t(x: number, y = 0, z = 0): Transform {
  return { position: [x, y, z], rotation: [0, 0, 0], scale: [1, 1, 1] };
}

describe("BatchTransformCommand", () => {
  it("executes and undoes transforms for all entries atomically", () => {
    const applied = new Map<string, Transform>();
    const history = new CommandHistory();

    const cmd = new BatchTransformCommand(
      [
        { objectId: "a", from: t(0), to: t(5) },
        { objectId: "b", from: t(2), to: t(7) },
      ],
      (id, transform) => applied.set(id, transform),
    );

    history.execute(cmd);
    expect(applied.get("a")?.position).toEqual([5, 0, 0]);
    expect(applied.get("b")?.position).toEqual([7, 0, 0]);

    history.undo();
    expect(applied.get("a")?.position).toEqual([0, 0, 0]);
    expect(applied.get("b")?.position).toEqual([2, 0, 0]);
  });

  it("editor.applyBatchTransform commits one undo step and patches document", async () => {
    const runtime = new FakeRuntime();
    const editor = createSceneEditor({ runtime });
    await editor.loadDocument({
      schemaVersion: SCHEMA_VERSION,
      sceneId: "s",
      revision: 0,
      objects: [
        { id: "a", type: "mesh", name: "A", position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        { id: "b", type: "mesh", name: "B", position: [2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      ],
      view: createDefaultViewState(),
    });

    editor.applyBatchTransform([
      { id: "a", from: t(0), to: t(3) },
      { id: "b", from: t(2), to: t(5) },
    ]);

    let doc = editor.getDocument();
    expect(doc.objects[0]?.position).toEqual([3, 0, 0]);
    expect(doc.objects[1]?.position).toEqual([5, 0, 0]);

    expect(editor.undo()).toBe(true);
    doc = editor.getDocument();
    expect(doc.objects[0]?.position).toEqual([0, 0, 0]);
    expect(doc.objects[1]?.position).toEqual([2, 0, 0]);
    expect(editor.canUndo).toBe(false);

    editor.destroy();
  });
});
