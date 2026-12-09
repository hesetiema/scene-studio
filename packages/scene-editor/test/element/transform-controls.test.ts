// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SceneEditorElement } from "../../src/element/scene-editor-element";
import { defineSceneEditor } from "../../src/element/register";
import { FakeRuntime } from "../../src/runtime/fake-runtime";

const ORIGINAL_FACTORY = SceneEditorElement.runtimeFactory;

function makeElement(): { el: SceneEditorElement; fake: FakeRuntime } {
  const fake = new FakeRuntime();
  SceneEditorElement.runtimeFactory = () => fake;
  const el = document.createElement("scene-editor") as SceneEditorElement;
  return { el, fake };
}

async function connected(el: SceneEditorElement): Promise<void> {
  document.body.appendChild(el);
  await el.ready;
}

beforeAll(() => {
  defineSceneEditor();
});

beforeEach(() => {
  document.body.innerHTML = "";
  SceneEditorElement.runtimeFactory = ORIGINAL_FACTORY;
});

afterEach(() => {
  SceneEditorElement.runtimeFactory = ORIGINAL_FACTORY;
});

describe("transform-space and transformSnap on SceneEditorElement", () => {
  it("defaults to world space and empty snap", async () => {
    const { el, fake } = makeElement();
    await connected(el);

    expect(el.transformSpace).toBe("world");
    expect(el.transformSnap).toEqual({});
    expect(fake.calls.setTransformSpace).toEqual([]);
    expect(fake.calls.setTransformSnap).toEqual([]);
  });

  it("pushes pre-connect transform-space attribute and transformSnap on init", async () => {
    const { el, fake } = makeElement();
    el.setAttribute("transform-space", "local");
    el.setTransformSnap({ translation: 0.5, rotation: Math.PI / 12, scale: 0.25 });

    await connected(el);

    expect(el.transformSpace).toBe("local");
    expect(fake.calls.setTransformSpace).toEqual(["local"]);
    expect(fake.calls.setTransformSnap).toEqual([
      { translation: 0.5, rotation: Math.PI / 12, scale: 0.25 },
    ]);
    expect(el.transformSnap).toEqual({
      translation: 0.5,
      rotation: Math.PI / 12,
      scale: 0.25,
    });
  });

  it("reflects transformSpace property and normalizes unknown values to world", async () => {
    const { el, fake } = makeElement();
    await connected(el);

    el.transformSpace = "local";
    expect(el.getAttribute("transform-space")).toBe("local");
    expect(fake.calls.setTransformSpace).toEqual(["local"]);

    el.setAttribute("transform-space", "invalid-space");
    expect(el.transformSpace).toBe("world");
    expect(fake.calls.setTransformSpace).toEqual(["local", "world"]);
  });

  it("updates transformSnap live and clears all axes on null", async () => {
    const { el, fake } = makeElement();
    await connected(el);

    el.transformSnap = { translation: 1, rotation: Math.PI / 4 };
    expect(fake.calls.setTransformSnap).toEqual([{ translation: 1, rotation: Math.PI / 4 }]);
    expect(el.transformSnap).toEqual({ translation: 1, rotation: Math.PI / 4 });

    el.setTransformSnap(null);
    expect(fake.calls.setTransformSnap.at(-1)).toEqual({
      translation: null,
      rotation: null,
      scale: null,
    });
    expect(el.transformSnap).toEqual({
      translation: null,
      rotation: null,
      scale: null,
    });
  });
});
