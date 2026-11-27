// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SceneEditorElement } from "../../src/element/scene-editor-element";
import { defineSceneEditor } from "../../src/element/register";
import { FakeRuntime } from "../../src/runtime/fake-runtime";

/**
 * The element's `onFrame` is the only per-frame door a host has. It must reach
 * the runtime (not buffer frames on the element), and it must let go cleanly —
 * a viewer that never subscribes has to stay on-demand, which is only true if
 * the last unsubscribe really detaches.
 */

const ORIGINAL_FACTORY = SceneEditorElement.runtimeFactory;

async function connect(): Promise<{ el: SceneEditorElement; fake: FakeRuntime }> {
  const fake = new FakeRuntime();
  SceneEditorElement.runtimeFactory = () => fake;
  const el = document.createElement("scene-editor") as SceneEditorElement;
  document.body.appendChild(el);
  await el.ready;
  return { el, fake };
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

describe("element per-frame callbacks", () => {
  it("forwards frames from the runtime and unsubscribes", async () => {
    const { el, fake } = await connect();

    const seen: Array<{ delta: number; elapsed: number }> = [];
    const unsubscribe = el.onFrame((info) => seen.push({ ...info }));
    expect(fake.frameSubscribers).toBe(1);

    fake.advanceFrame(0.25);
    expect(seen[0]?.delta).toBe(0.25);

    unsubscribe();
    expect(fake.frameSubscribers).toBe(0);
    fake.advanceFrame(0.25);
    expect(seen).toHaveLength(1);
  });

  it("rejects with a lifecycle error before the element has a runtime", () => {
    const el = document.createElement("scene-editor") as SceneEditorElement;
    expect(() => el.onFrame(() => {})).toThrow(/not initialized/i);
  });
});
