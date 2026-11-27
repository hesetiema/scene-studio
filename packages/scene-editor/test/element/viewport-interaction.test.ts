// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { createDefaultViewState } from "../../src/core/document/default-view";
import { SceneEditorElement } from "../../src/element/scene-editor-element";
import { defineSceneEditor } from "../../src/element/register";
import { FakeRuntime } from "../../src/runtime/fake-runtime";
import { SCHEMA_VERSION, type SceneDocument } from "../../src/core/document/schema";

const ORIGINAL_FACTORY = SceneEditorElement.runtimeFactory;

const doc: SceneDocument = {
  schemaVersion: SCHEMA_VERSION,
  view: createDefaultViewState(),
  sceneId: "s1",
  revision: 0,
  objects: [
    {
      id: "box-1",
      type: "mesh",
      name: "Box",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    },
    {
      id: "box-2",
      type: "mesh",
      name: "Box2",
      position: [2, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    },
  ],
};

describe("SceneEditorElement viewport interaction", () => {
  beforeAll(() => {
    defineSceneEditor();
  });

  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    SceneEditorElement.runtimeFactory = ORIGINAL_FACTORY;
  });

  async function setup(): Promise<{ el: SceneEditorElement; fake: FakeRuntime }> {
    const fake = new FakeRuntime();
    SceneEditorElement.runtimeFactory = () => fake;
    const el = document.createElement("scene-editor") as SceneEditorElement;
    document.body.appendChild(el);
    await el.ready;
    await el.loadDocument(doc);
    return { el, fake };
  }

  it("click on canvas picks and selects the hit object", async () => {
    const { el, fake } = await setup();
    fake.pickResult = "box-1";
    const canvas = el.querySelector("canvas")!;
    canvas.dispatchEvent(
      new MouseEvent("click", { clientX: 10, clientY: 20, bubbles: true }),
    );
    expect(fake.calls.pick).toEqual([[10, 20]]);
    expect(fake.calls.select).toContainEqual(["box-1"]);
    expect(el.selectedIds).toEqual(["box-1"]);
  });

  it("click on empty space clears selection", async () => {
    const { el, fake } = await setup();
    el.selectObject("box-1");
    fake.pickResult = null;
    const canvas = el.querySelector("canvas")!;
    canvas.dispatchEvent(new MouseEvent("click", { clientX: 5, clientY: 5, bubbles: true }));
    expect(fake.calls.clearSelection).toBeGreaterThanOrEqual(1);
  });

  it("emits selection-change when runtime reports selection", async () => {
    const { el, fake } = await setup();
    const spy = vi.fn();
    el.addEventListener("selection-change", spy);
    fake.events.emit("selection-change", { ids: ["box-2"] });
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ detail: { ids: ["box-2"] } }),
    );
  });

  it("ignores click after an orbit pointer drag (> 5px)", async () => {
    const { el, fake } = await setup();
    el.selectObject("box-1");
    fake.calls.pick.length = 0;
    fake.calls.clearSelection = 0;
    fake.pickResult = null;

    const canvas = el.querySelector("canvas")!;
    canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: 100, clientY: 100, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: 130, clientY: 105, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent("click", { clientX: 130, clientY: 105, bubbles: true }));

    expect(fake.calls.pick).toEqual([]);
    expect(fake.calls.clearSelection).toBe(0);
    expect(el.selectedIds).toEqual(["box-1"]);
  });

  it("treats a drag that returns near the origin as a drag, not a click", async () => {
    const { el, fake } = await setup();
    fake.pickResult = "box-2";

    const canvas = el.querySelector("canvas")!;
    canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: 50, clientY: 50, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: 90, clientY: 50, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: 51, clientY: 50, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent("click", { clientX: 51, clientY: 50, bubbles: true }));

    expect(fake.calls.pick).toEqual([]);
    expect(el.selectedIds).toEqual([]);
  });

  it("still picks when pointerdown→click movement stays within threshold", async () => {
    const { el, fake } = await setup();
    fake.pickResult = "box-2";

    const canvas = el.querySelector("canvas")!;
    canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: 50, clientY: 50, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: 52, clientY: 51, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent("click", { clientX: 52, clientY: 51, bubbles: true }));

    expect(fake.calls.pick).toEqual([[52, 51]]);
    expect(el.selectedIds).toEqual(["box-2"]);
  });
});
