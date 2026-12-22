import { describe, expect, it } from "vitest";
import {
  createEmptyDocument,
  createSceneEditor,
  createSceneToolExecutor,
  FakeRuntime,
  SCENE_TOOL_DEFINITIONS,
  ViewStateSchema,
} from "../../src/index";

describe("AI Agent Scene Tool Protocol (createSceneToolExecutor)", () => {
  it("exposes 12 JSON-Schema tool definitions generated directly from Zod schemas", () => {
    expect(SCENE_TOOL_DEFINITIONS.length).toBe(12);
    const byName = new Map(SCENE_TOOL_DEFINITIONS.map((d) => [d.name, d]));
    expect(byName.has("inspect_scene")).toBe(true);
    expect(byName.has("add_object")).toBe(true);
    expect(byName.has("batch_transform")).toBe(true);

    // Verify Zod-generated schemas expand strict nested properties for LLMs
    const setMatSchema = JSON.stringify(byName.get("set_material")!.inputSchema);
    expect(setMatSchema).toContain('"color"');
    expect(setMatSchema).toContain('"roughness"');
    expect(setMatSchema).toContain('"metalness"');
    expect(setMatSchema).toContain('"opacity"');

    const setViewSchema = JSON.stringify(byName.get("set_view")!.inputSchema);
    expect(setViewSchema).toContain('"camera"');
    expect(setViewSchema).toContain('"lights"');
    expect(setViewSchema).toContain('"environment"');
  });

  it("rejects malformed set_view patches without corrupting or dirtying the document", async () => {
    const editor = createSceneEditor({ runtime: new FakeRuntime() });
    await editor.loadDocument(createEmptyDocument({ sceneId: "ai-view-guard" }));
    const tools = createSceneToolExecutor(editor);
    const before = editor.getViewState();

    // Invalid 2-element camera position must be rejected by Zod
    const bad = await tools.execute({
      name: "set_view",
      arguments: { view: { camera: { position: [1, 2] } } },
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe("validation");
    expect(editor.getViewState()).toEqual(before);
    expect(editor.dirty).toBe(false);
  });

  it("supports allowlist scoping, inspect_scene pagination, and atomic executeTransaction rollback", async () => {
    const editor = createSceneEditor({ runtime: new FakeRuntime() });
    await editor.loadDocument(createEmptyDocument({ sceneId: "ai-tx" }));

    // 1. Allowlist restricts definitions and blocks unlisted calls
    const readOnly = createSceneToolExecutor(editor, { allowlist: ["inspect_scene"] });
    expect(readOnly.definitions.map((d) => d.name)).toEqual(["inspect_scene"]);
    const blocked = await readOnly.execute({ name: "undo" });
    expect(blocked.ok).toBe(false);

    // 2. Atomic transaction rolls back preceding steps when a later step fails
    const tools = createSceneToolExecutor(editor);
    const tx = await tools.executeTransaction([
      {
        name: "add_object",
        arguments: {
          id: "tmp-1",
          type: "primitive",
          name: "Temp 1",
          geometry: { kind: "box" },
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      },
      {
        name: "set_transform",
        arguments: { id: "tmp-1", position: [5, 0, 0] },
      },
      {
        name: "set_transform",
        arguments: { id: "missing-id", position: [1, 1, 1] },
      },
    ]);
    expect(tx.ok).toBe(false);
    expect(tx.failedIndex).toBe(2);
    expect(editor.getDocument().objects).toHaveLength(0);

    // 3. Pagination on inspect_scene
    await tools.executeBatch([
      {
        name: "add_object",
        arguments: {
          id: "p1",
          type: "group",
          name: "P1",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      },
      {
        name: "add_object",
        arguments: {
          id: "p2",
          type: "group",
          name: "P2",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      },
      {
        name: "add_object",
        arguments: {
          id: "p3",
          type: "group",
          name: "P3",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      },
    ]);
    const page1 = await tools.execute({
      name: "inspect_scene",
      arguments: { offset: 0, limit: 2, includeView: false },
    });
    expect(page1.ok).toBe(true);
    if (page1.ok) {
      const res = page1.result as { objects: unknown[]; totalMatched: number; hasMore: boolean };
      expect(res.objects).toHaveLength(2);
      expect(res.totalMatched).toBe(3);
      expect(res.hasMore).toBe(true);
    }
  });

  it("executes full create → transform → material → clone → reparent → undo/redo flow deterministically in Node", async () => {
    const editor = createSceneEditor({ runtime: new FakeRuntime() });
    await editor.loadDocument(createEmptyDocument({ sceneId: "ai-demo" }));
    const tools = createSceneToolExecutor(editor);

    // 1. Add group + primitive
    const addResults = await tools.executeBatch([
      {
        name: "add_object",
        arguments: {
          id: "grp-1",
          type: "group",
          name: "Root Group",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      },
      {
        name: "add_object",
        arguments: {
          id: "box-1",
          type: "primitive",
          name: "Hero Box",
          geometry: { kind: "box" },
          position: [0, 0.5, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      },
    ]);
    expect(addResults.every((r) => r.ok)).toBe(true);

    // 2. Reparent & partial transform
    const reparent = await tools.execute({
      name: "reparent_object",
      arguments: { id: "box-1", parentId: "grp-1" },
    });
    expect(reparent.ok).toBe(true);

    const move = await tools.execute({
      name: "set_transform",
      arguments: { id: "box-1", position: [2, 1, -1] },
    });
    expect(move.ok).toBe(true);
    expect(editor.getDocument().objects.find((o) => o.id === "box-1")?.position).toEqual([2, 1, -1]);

    // 3. Material override
    const mat = await tools.execute({
      name: "set_material",
      arguments: { id: "box-1", material: { color: "#ff5500", roughness: 0.25 } },
    });
    expect(mat.ok).toBe(true);

    // 4. Clone + atomic batch_transform
    const cloned = await tools.execute({
      name: "clone_object",
      arguments: { id: "box-1", offset: [3, 0, 0] },
    });
    expect(cloned.ok).toBe(true);
    const cloneId = (cloned as { ok: true; result: { cloneId: string } }).result.cloneId;

    const batch = await tools.execute({
      name: "batch_transform",
      arguments: {
        transforms: [
          { id: "box-1", scale: [2, 2, 2] },
          { id: cloneId, scale: [2, 2, 2] },
        ],
      },
    });
    expect(batch.ok).toBe(true);

    // 5. Select + set_view + inspect_scene
    await tools.execute({ name: "select_objects", arguments: { ids: ["box-1", cloneId] } });
    await tools.execute({
      name: "set_view",
      arguments: { view: { camera: { position: [8, 6, 8], target: [1, 0, 0], fov: 45 } } },
    });

    const inspected = await tools.execute({
      name: "inspect_scene",
      arguments: { objectIds: ["box-1"], includeView: false },
    });
    expect(inspected.ok).toBe(true);
    if (inspected.ok) {
      const data = inspected.result as {
        sceneId: string;
        objectCount: number;
        objects: unknown[];
        selectedIds: string[];
        view?: unknown;
      };
      expect(data.sceneId).toBe("ai-demo");
      expect(data.objectCount).toBe(3);
      expect(data.objects).toHaveLength(1);
      expect(data.selectedIds).toEqual(["box-1", cloneId]);
      expect(data.view).toBeUndefined();
    }

    // 6. Undo reverts atomic batch_transform in one step
    const undone = await tools.execute({ name: "undo" });
    expect(undone.ok).toBe(true);
    expect(editor.getDocument().objects.find((o) => o.id === "box-1")?.scale).toEqual([1, 1, 1]);
    expect(editor.getDocument().objects.find((o) => o.id === cloneId)?.scale).toEqual([1, 1, 1]);

    // 7. Redo reapplies it
    const redone = await tools.execute({ name: "redo" });
    expect(redone.ok).toBe(true);
    expect(editor.getDocument().objects.find((o) => o.id === "box-1")?.scale).toEqual([2, 2, 2]);
  });

  it("returns structured error payloads instead of throwing on invalid inputs or unknown tools", async () => {
    const editor = createSceneEditor({ runtime: new FakeRuntime() });
    await editor.loadDocument(createEmptyDocument({ sceneId: "ai-err" }));
    const tools = createSceneToolExecutor(editor);

    const unknown = await tools.execute({ name: "fly_to_mars" });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error.code).toBe("validation");

    const invalidDto = await tools.execute({
      name: "add_object",
      arguments: { id: "", type: "primitive" },
    });
    expect(invalidDto.ok).toBe(false);
    if (!invalidDto.ok) expect(invalidDto.error.code).toBe("validation");

    const missing = await tools.execute({
      name: "set_transform",
      arguments: { id: "does-not-exist", position: [1, 2, 3] },
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.message).toContain("does-not-exist");
  });

  it("derives set_view JSON Schema and validation from ViewStateSchema for every camera/lights/environment field", async () => {
    const byName = new Map(SCENE_TOOL_DEFINITIONS.map((d) => [d.name, d]));
    const viewDef = byName.get("set_view")!;
    const viewProps = (viewDef.inputSchema as {
      properties: {
        view: {
          properties: {
            camera: { properties: Record<string, unknown> };
            lights: {
              properties: {
                ambient: { properties: Record<string, unknown> };
                directional: { properties: Record<string, unknown> };
                additional: unknown;
              };
            };
            environment: { properties: Record<string, unknown> };
          };
        };
      };
    }).properties.view.properties;

    expect(Object.keys(viewProps.camera.properties).sort()).toEqual(
      Object.keys(ViewStateSchema.shape.camera.shape).sort(),
    );
    expect(Object.keys(viewProps.lights.properties).sort()).toEqual(
      Object.keys(ViewStateSchema.shape.lights.shape).sort(),
    );
    expect(Object.keys(viewProps.lights.properties.ambient.properties).sort()).toEqual(
      Object.keys(ViewStateSchema.shape.lights.shape.ambient.shape).sort(),
    );
    expect(Object.keys(viewProps.lights.properties.directional.properties).sort()).toEqual(
      Object.keys(ViewStateSchema.shape.lights.shape.directional.shape).sort(),
    );

    const envSchemaKeys = Object.keys(ViewStateSchema.shape.environment.shape).sort();
    const envJsonKeys = Object.keys(viewProps.environment.properties).sort();
    expect(envJsonKeys).toEqual(envSchemaKeys);
    // Dead hand-written names from the old schema must not come back.
    expect(envJsonKeys).not.toContain("environmentImage");
    expect(envJsonKeys).not.toContain("skyboxImage");
    expect(envJsonKeys).not.toContain("shadowIntensity");
    expect(envJsonKeys).not.toContain("shadowSoftness");

    const editor = createSceneEditor({ runtime: new FakeRuntime() });
    await editor.loadDocument(createEmptyDocument({ sceneId: "ai-view-fields" }));
    const tools = createSceneToolExecutor(editor);

    const samples: Record<string, unknown> = {
      background: "#102030",
      gridVisible: false,
      iblIntensity: 0.75,
      hdr: { assetId: "env.hdr", intensity: 1.2 },
      skybox: { assetId: "sky.hdr", intensity: 0.8 },
      contactShadow: { enabled: true, opacity: 0.4, softness: 0.5, height: 0.01 },
    };
    expect(Object.keys(samples).sort()).toEqual(envSchemaKeys);

    for (const [key, value] of Object.entries(samples)) {
      const res = await tools.execute({
        name: "set_view",
        arguments: { view: { environment: { [key]: value } } },
      });
      expect(res.ok, `environment.${key} should be accepted`).toBe(true);
      const view = editor.getViewState();
      expect((view.environment as Record<string, unknown>)[key]).toEqual(value);
      expect(() => ViewStateSchema.parse(view)).not.toThrow();
      expect(
        (editor.getDocument().view.environment as Record<string, unknown>)[key],
      ).toEqual(value);
    }

    const dead = await tools.execute({
      name: "set_view",
      arguments: { view: { environment: { environmentImage: "legacy.hdr" } } },
    });
    expect(dead.ok).toBe(false);
    if (!dead.ok) expect(dead.error.code).toBe("validation");
  });

  it("executeTransaction is atomic across merges, rejects undo/redo inside, and restores redo/dirty/view/selection", async () => {
    const editor = createSceneEditor({ runtime: new FakeRuntime() });
    await editor.loadDocument(createEmptyDocument({ sceneId: "ai-tx-atomic" }));
    const tools = createSceneToolExecutor(editor);

    await editor.addObject({
      id: "a",
      type: "group",
      name: "A",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    });
    const t0 = {
      position: [0, 0, 0] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
    };
    const t1 = { ...t0, position: [1, 0, 0] as [number, number, number] };
    editor.applyTransform("a", t0, t1);

    // 1. A transaction's first transform must not merge into the transform
    // that was already on the undo stack (rollback used to undo too far).
    const mergedTx = await tools.executeTransaction([
      { name: "set_transform", arguments: { id: "a", position: [2, 0, 0] } },
      { name: "set_transform", arguments: { id: "a", position: [3, 0, 0] } },
      { name: "set_transform", arguments: { id: "missing", position: [0, 0, 0] } },
    ]);
    expect(mergedTx.ok).toBe(false);
    expect(mergedTx.failedIndex).toBe(2);
    expect(editor.getDocument().objects.find((o) => o.id === "a")?.position).toEqual([1, 0, 0]);
    // Pre-transaction history is intact: one undo returns to the original position.
    expect(editor.canUndo).toBe(true);
    editor.undo();
    expect(editor.getDocument().objects.find((o) => o.id === "a")?.position).toEqual([0, 0, 0]);
    editor.redo();
    expect(editor.getDocument().objects.find((o) => o.id === "a")?.position).toEqual([1, 0, 0]);

    // 2. undo/redo inside a transaction is rejected and the scope is rolled back.
    editor.markSaved(1);
    editor.select(["a"]);
    const beforeView = editor.getViewState();
    expect(editor.dirty).toBe(false);
    const rejectedUndo = await tools.executeTransaction([
      { name: "select_objects", arguments: { ids: [] } },
      { name: "set_view", arguments: { view: { environment: { gridVisible: false } } } },
      { name: "set_transform", arguments: { id: "a", position: [9, 0, 0] } },
      { name: "undo" },
    ]);
    expect(rejectedUndo.ok).toBe(false);
    expect(rejectedUndo.failedIndex).toBe(3);
    expect(rejectedUndo.results[3]?.ok).toBe(false);
    if (rejectedUndo.results[3] && !rejectedUndo.results[3].ok) {
      expect(rejectedUndo.results[3].error.code).toBe("validation");
    }
    expect([...editor.selectedIds]).toEqual(["a"]);
    expect(editor.getViewState()).toEqual(beforeView);
    expect(editor.getDocument().view.environment).toEqual(beforeView.environment);
    expect(editor.dirty).toBe(false);
    expect(editor.getDocument().objects.find((o) => o.id === "a")?.position).toEqual([1, 0, 0]);
    expect(editor.canRedo).toBe(false);

    // 3. A failing transaction restores the pre-existing redo branch instead of
    // leaving rolled-back work reachable via redo.
    await editor.loadDocument(createEmptyDocument({ sceneId: "ai-tx-redo" }));
    await editor.addObject({
      id: "orig",
      type: "group",
      name: "Orig",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    });
    editor.undo();
    expect(editor.getDocument().objects).toHaveLength(0);
    expect(editor.canRedo).toBe(true);
    expect(editor.dirty).toBe(false);

    const redoPreserved = await tools.executeTransaction([
      {
        name: "add_object",
        arguments: {
          id: "temp",
          type: "group",
          name: "Temp",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      },
      { name: "set_transform", arguments: { id: "missing", position: [0, 0, 0] } },
    ]);
    expect(redoPreserved.ok).toBe(false);
    expect(editor.getDocument().objects).toHaveLength(0);
    expect(editor.canRedo).toBe(true);
    expect(editor.dirty).toBe(false);
    editor.redo();
    expect(editor.getDocument().objects.map((o) => o.id)).toEqual(["orig"]);
  });
});
