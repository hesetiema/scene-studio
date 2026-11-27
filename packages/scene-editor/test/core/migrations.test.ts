import { describe, expect, it } from "vitest";
import { migrateSceneDocument, migrations } from "../../src/core/document/migrations";
import { createDefaultViewState } from "../../src/core/document/default-view";
import { SCHEMA_VERSION } from "../../src/core/document/schema";
import { SceneEditorError, SceneErrorCode } from "../../src/core/events/errors";

const v1 = { schemaVersion: 1, sceneId: "s", revision: 3, objects: [] };

describe("migrateSceneDocument", () => {
  it("materialises view defaults for a v1 document and bumps the version", () => {
    const { document, applied } = migrateSceneDocument(v1);
    expect(applied).toEqual([
      { from: 1, to: 2 },
      { from: 2, to: 3 },
      { from: 3, to: 4 },
      { from: 4, to: 5 },
      { from: 5, to: 6 },
    ]);
    expect(document).toEqual({
      ...v1,
      schemaVersion: SCHEMA_VERSION,
      view: createDefaultViewState(),
    });
  });

  it("upgrades v2 through the whole chain without reshaping anything", () => {
    const v2 = { ...v1, schemaVersion: 2, view: createDefaultViewState() };
    const { document, applied } = migrateSceneDocument(v2);
    expect(applied).toEqual([
      { from: 2, to: 3 },
      { from: 3, to: 4 },
      { from: 4, to: 5 },
      { from: 5, to: 6 },
    ]);
    // v3/v4/v5/v6 only added optional fields, so the payload is identical apart from the stamp.
    expect(document).toEqual({ ...v2, schemaVersion: SCHEMA_VERSION });
  });

  it("leaves an existing view untouched when upgrading", () => {
    const view = createDefaultViewState();
    view.camera.fov = 35;
    const { document } = migrateSceneDocument({ ...v1, view });
    expect((document as { view: typeof view }).view).toEqual(view);
  });

  it("does not mutate its argument", () => {
    const input = { schemaVersion: 1, sceneId: "s", revision: 0, objects: [] };
    migrateSceneDocument(input);
    expect(input).toEqual({ schemaVersion: 1, sceneId: "s", revision: 0, objects: [] });
  });

  it("is idempotent for the current version", () => {
    const current = { ...v1, schemaVersion: SCHEMA_VERSION, view: createDefaultViewState() };
    const { document, applied } = migrateSceneDocument(current);
    expect(applied).toEqual([]);
    expect(document).toEqual(current);
  });

  it("rejects a missing or non-integer schemaVersion", () => {
    for (const bad of [{}, { schemaVersion: "1" }, { schemaVersion: 1.5 }, null, []]) {
      try {
        migrateSceneDocument(bad);
        expect.unreachable("should have thrown");
      } catch (err) {
        expect((err as SceneEditorError).code).toBe(SceneErrorCode.Validation);
        expect((err as SceneEditorError).detail).toMatchObject({
          reason: "invalid-schema-version",
        });
      }
    }
  });

  it("rejects a version below the first supported one", () => {
    try {
      migrateSceneDocument({ ...v1, schemaVersion: 0 });
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as SceneEditorError).detail).toMatchObject({ reason: "invalid-schema-version" });
    }
  });

  it("rejects a document from the future", () => {
    try {
      migrateSceneDocument({ ...v1, schemaVersion: 99 });
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as SceneEditorError).detail).toMatchObject({
        reason: "unsupported-schema-version",
        found: 99,
        supported: [1, SCHEMA_VERSION],
      });
    }
  });

  it("upgrades a v5 document by stamping the version only", () => {
    const v5 = {
      schemaVersion: 5,
      sceneId: "s",
      revision: 2,
      objects: [
        {
          id: "obj-1",
          type: "mesh",
          name: "Box",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
      // A v5 document without `custom` objects is already a valid v6 document.
      view: createDefaultViewState(),
    };
    const { document, applied } = migrateSceneDocument(v5);
    expect(applied).toEqual([{ from: 5, to: 6 }]);
    expect(document).toEqual({ ...v5, schemaVersion: SCHEMA_VERSION });
  });

  it("keeps the registry contiguous up to SCHEMA_VERSION", () => {
    // Fails when SCHEMA_VERSION is bumped without adding a migration step —
    // the same condition the missing-migration guard reports at runtime.
    let version = 1;
    while (version < SCHEMA_VERSION) {
      const step = migrations.find((m) => m.from === version);
      expect(step, `missing migration from schemaVersion ${version}`).toBeDefined();
      version = step!.to;
    }
    expect(version).toBe(SCHEMA_VERSION);
  });
});
