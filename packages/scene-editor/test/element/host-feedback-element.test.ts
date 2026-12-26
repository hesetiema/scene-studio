// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { defineSceneEditor } from "../../src/element/register";
import {
  SceneEditorElement,
  type RuntimeFactoryOptions,
} from "../../src/element/scene-editor-element";
import { FakeRuntime } from "../../src/runtime/fake-runtime";
import { SCHEMA_VERSION } from "../../src/core/document/schema";
import { createDefaultViewState } from "../../src/core/document/default-view";

function makeDoc() {
  return {
    schemaVersion: SCHEMA_VERSION,
    sceneId: "controlled-test",
    revision: 0,
    objects: [
      {
        id: "obj-1",
        type: "primitive" as const,
        name: "Box",
        geometry: { kind: "box" as const },
        position: [0, 0, 0] as const,
        rotation: [0, 0, 0] as const,
        scale: [1, 1, 1] as const,
      },
    ],
    view: createDefaultViewState(),
  };
}

describe("SceneEditorElement host feedback features (up-axis, external history, gizmo/context events)", () => {
  beforeAll(() => {
    defineSceneEditor();
  });

  const elements: SceneEditorElement[] = [];

  afterEach(() => {
    for (const el of elements.splice(0)) el.remove();
  });

  function mountElement(attrs: Record<string, string> = {}) {
    let capturedOptions: RuntimeFactoryOptions | undefined;
    const runtime = new FakeRuntime();
    const el = document.createElement("scene-editor") as SceneEditorElement;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.runtimeFactory = (_canvas, options) => {
      capturedOptions = options;
      return runtime;
    };
    document.body.appendChild(el);
    elements.push(el);
    return { el, runtime, getCapturedOptions: () => capturedOptions };
  }

  it("forwards up-axis attribute to runtimeFactory", async () => {
    const { el, getCapturedOptions } = mountElement({ "up-axis": "z" });
    await el.ready;
    expect(el.upAxis).toBe("z");
    expect(getCapturedOptions()?.upAxis).toBe("z");
  });

  it("supports history='external' controlled mode and syncObjectTransform without polluting undo stack", async () => {
    const { el, runtime } = mountElement({ history: "external" });
    await el.ready;
    await el.loadDocument(makeDoc());

    const commits: unknown[] = [];
    el.addEventListener("transform-commit", (e) => commits.push(e.detail));

    const from = { position: [0, 0, 0] as const, rotation: [0, 0, 0] as const, scale: [1, 1, 1] as const };
    const to = { position: [5, 0, 0] as const, rotation: [0, 0, 0] as const, scale: [1, 1, 1] as const };

    runtime.events.emit("transform-commit", { id: "obj-1", from, to });

    expect(commits).toEqual([{ id: "obj-1", from, to }]);
    expect(el.canUndo).toBe(false);
    expect(el.dirty).toBe(false);
    expect(el.getDocument().objects[0]?.position).toEqual([5, 0, 0]);
    expect(runtime.calls.applyTransform.at(-1)).toEqual({ id: "obj-1", transform: to });

    // Direct syncObjectTransform updates both runtime and document silently.
    const synced = { position: [9, 1, 2] as const, rotation: [0, 0, 0] as const, scale: [1, 1, 1] as const };
    el.syncObjectTransform("obj-1", synced);
    expect(el.canUndo).toBe(false);
    expect(el.dirty).toBe(false);
    expect(el.getDocument().objects[0]?.position).toEqual([9, 1, 2]);

    // Ctrl+Z is not consumed in history="external" mode.
    el.tabIndex = 0;
    el.focus();
    const keyEvent = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true });
    el.dispatchEvent(keyEvent);
    expect(keyEvent.defaultPrevented).toBe(false);
  });

  it("forwards updateObjectParams, invalidate, setTransformAxes, isGizmoDragging, and gizmo/context events", async () => {
    const { el, runtime } = mountElement();
    // Pre-connect setTransformAxes is remembered and pushed on init.
    el.setTransformAxes({ x: false, y: true, z: true });
    await el.ready;

    expect(runtime.transformAxes).toEqual({ x: false, y: true, z: true });
    expect(el.transformAxes).toEqual({ x: false, y: true, z: true });

    el.invalidate();
    expect(runtime.calls.invalidate).toBe(1);

    expect(el.updateObjectParams("obj-1", { color: "#00ff00" })).toBe(true);
    expect(runtime.calls.updateObjectParams).toEqual([
      { id: "obj-1", params: { color: "#00ff00" } },
    ]);

    const events: string[] = [];
    el.addEventListener("gizmo-drag-start", () => events.push("drag-start"));
    el.addEventListener("gizmo-drag-end", () => events.push("drag-end"));
    el.addEventListener("context-lost", () => events.push("context-lost"));
    el.addEventListener("context-restored", () => events.push("context-restored"));

    runtime.simulateGizmoDragStart(["obj-1"]);
    expect(el.isGizmoDragging).toBe(true);
    runtime.simulateGizmoDragEnd(["obj-1"]);
    expect(el.isGizmoDragging).toBe(false);

    runtime.simulateContextLost("GPU reset");
    runtime.simulateContextRestored();

    expect(events).toEqual(["drag-start", "drag-end", "context-lost", "context-restored"]);
  });
});
