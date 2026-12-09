import { describe, expect, it } from "vitest";
import { createDefaultViewState } from "../../src/core/document/default-view";
import { createSceneEditor } from "../../src/runtime/create-scene-editor";
import { FakeRuntime } from "../../src/runtime/fake-runtime";
import { SceneEditorError } from "../../src/core/events/errors";
import { SCHEMA_VERSION, type SceneDocument, type SceneObjectDTO } from "../../src/core/document/schema";

const IDENTITY: { rotation: [number, number, number]; scale: [number, number, number] } = {
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
};

function flat(): SceneDocument {
  return {
    schemaVersion: SCHEMA_VERSION,
    view: createDefaultViewState(),
    sceneId: "clone-flat",
    revision: 1,
    objects: [
      { id: "a", type: "mesh", name: "A", position: [0, 0, 0], ...IDENTITY },
      { id: "b", type: "mesh", name: "B", position: [5, 0, 0], ...IDENTITY },
    ],
  };
}

/** `g` → `a`, then root `b` → `c`, so a subtree clone is not the whole scene. */
function tree(): SceneDocument {
  return {
    schemaVersion: SCHEMA_VERSION,
    view: createDefaultViewState(),
    sceneId: "clone-tree",
    revision: 4,
    objects: [
      { id: "g", type: "group", name: "G", position: [0, 0, 0], ...IDENTITY },
      { id: "a", type: "mesh", name: "A", parentId: "g", position: [1, 2, 3], ...IDENTITY },
      { id: "b", type: "mesh", name: "B", position: [5, 0, 0], ...IDENTITY },
      { id: "c", type: "mesh", name: "C", parentId: "b", position: [0, 1, 0], ...IDENTITY },
    ],
  };
}

function setup(document: SceneDocument) {
  const fake = new FakeRuntime();
  const editor = createSceneEditor({ runtime: fake });
  return { fake, editor, loaded: editor.loadDocument(document) };
}

const byName = (objects: readonly SceneObjectDTO[], name: string): SceneObjectDTO | undefined =>
  objects.find((object) => object.name === name);

describe("cloneObject — single object", () => {
  it("inserts a fresh copy right after the original and offsets it", async () => {
    const { editor, loaded } = setup(flat());
    await loaded;

    const cloneId = await editor.cloneObject("a", { offset: [0, 2, 0] });

    const objects = editor.getDocument().objects;
    expect(objects).toHaveLength(3);
    expect(cloneId).not.toBe("a");
    expect(objects.map((object) => object.name)).toEqual(["A", "A", "B"]);
    const clone = objects[1]!;
    expect(clone.id).toBe(cloneId);
    expect(clone.position).toEqual([0, 2, 0]);
    expect(editor.dirty).toBe(true);
  });

  it("undoes and redoes the whole copy in one step", async () => {
    const { editor, loaded } = setup(flat());
    await loaded;
    const cloneId = await editor.cloneObject("a");

    expect(editor.undo()).toBe(true);
    expect(editor.getDocument().objects.map((object) => object.id)).toEqual(["a", "b"]);

    expect(editor.redo()).toBe(true);
    const objects = editor.getDocument().objects;
    expect(objects).toHaveLength(3);
    expect(objects[1]?.id).toBe(cloneId);
  });

  it("rejects an unknown source id", async () => {
    const { editor, loaded } = setup(flat());
    await loaded;
    const error = await editor.cloneObject("nope").catch((err: unknown) => err);
    expect(error).toBeInstanceOf(SceneEditorError);
    expect((error as SceneEditorError).code).toBe("validation");
    expect(editor.getDocument().objects).toHaveLength(2);
  });

  it("requires a runtime with incremental object commands", async () => {
    const { editor, fake, loaded } = setup(flat());
    await loaded;
    Object.defineProperty(fake, "addObject", { value: undefined, configurable: true });
    await expect(editor.cloneObject("a")).rejects.toBeInstanceOf(SceneEditorError);
    expect(editor.getDocument().objects).toHaveLength(2);
  });
});

describe("cloneObject — subtree", () => {
  it("re-parents the copy inside itself and keeps the clone beside the original", async () => {
    const { editor, loaded } = setup(tree());
    await loaded;

    const cloneId = await editor.cloneObject("b");

    const objects = editor.getDocument().objects;
    expect(objects).toHaveLength(6);
    // g, a, b, c, b', c' — the copy is contiguous, right after the source subtree.
    expect(objects.map((object) => object.name)).toEqual(["G", "A", "B", "C", "B", "C"]);
    const [cloneB, cloneC] = objects.slice(4) as [SceneObjectDTO, SceneObjectDTO];
    expect(cloneB.id).toBe(cloneId);
    expect(cloneB.parentId).toBeUndefined();
    expect(cloneC.parentId).toBe(cloneB.id);
    expect(cloneC.position).toEqual([0, 1, 0]);
  });

  it("keeps the original parent, so a child clone stays a sibling", async () => {
    const { editor, loaded } = setup(tree());
    await loaded;

    await editor.cloneObject("a");

    const objects = editor.getDocument().objects;
    expect(objects.map((object) => object.name)).toEqual(["G", "A", "A", "B", "C"]);
    expect(objects[2]?.parentId).toBe("g");
  });

  it("mounts root before children and drops the copy again on undo", async () => {
    const { editor, fake, loaded } = setup(tree());
    await loaded;

    const cloneId = await editor.cloneObject("b");
    expect(fake.calls.addObject.map((dto) => dto.name)).toEqual(["B", "C"]);

    expect(editor.undo()).toBe(true);
    expect(editor.getDocument().objects.map((object) => object.id)).toEqual(["g", "a", "b", "c"]);
    expect(fake.calls.removeObject).toEqual(expect.arrayContaining([cloneId]));
  });

  it("rolls back the objects it already mounted when a later mount fails", async () => {
    const { editor, fake, loaded } = setup(tree());
    await loaded;
    let mounted = 0;
    fake.addObject = (dto: SceneObjectDTO): void => {
      mounted += 1;
      if (mounted === 2) throw new Error(`mount failed for ${dto.name}`);
      fake.calls.addObject.push(structuredClone(dto));
    };

    await expect(editor.cloneObject("b")).rejects.toThrow(/mount failed for C/);
    expect(editor.getDocument().objects.map((object) => object.id)).toEqual([
      "g",
      "a",
      "b",
      "c",
    ]);
    const firstId = fake.calls.addObject[0]?.id;
    expect(firstId).toBeDefined();
    expect(fake.calls.removeObject).toEqual([firstId]);
  });

  it("mounts root before child when child precedes parent in doc.objects (after reparent)", async () => {
    const doc: SceneDocument = {
      schemaVersion: SCHEMA_VERSION,
      view: createDefaultViewState(),
      sceneId: "reparent-order",
      revision: 1,
      objects: [
        {
          id: "child",
          name: "Child",
          type: "mesh",
          position: [0, 0, 0],
          ...IDENTITY,
        },
        {
          id: "parent",
          name: "Parent",
          type: "group",
          position: [1, 0, 0],
          ...IDENTITY,
        },
      ],
    };
    const { editor, fake, loaded } = setup(doc);
    await loaded;

    editor.reparent("child", "parent");
    fake.calls.addObject.length = 0;

    const cloneRootId = await editor.cloneObject("parent");
    // Root-first: parent clone must mount before child clone, and cloneRootId is the parent clone.
    expect(fake.calls.addObject).toHaveLength(2);
    expect(fake.calls.addObject[0]?.name).toBe("Parent");
    expect(fake.calls.addObject[0]?.id).toBe(cloneRootId);
    expect(fake.calls.addObject[1]?.name).toBe("Child");
    expect(fake.calls.addObject[1]?.parentId).toBe(cloneRootId);

    // Removing and undoing the original subtree also mounts parent before child.
    fake.calls.addObject.length = 0;
    editor.removeObject("parent");
    editor.undo();
    expect(fake.calls.addObject.map((o) => o.id)).toEqual(["parent", "child"]);
  });
});
