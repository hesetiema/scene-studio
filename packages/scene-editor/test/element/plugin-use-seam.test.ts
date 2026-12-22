// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SceneEditorElement } from "../../src/element/scene-editor-element";
import { defineSceneEditor } from "../../src/element/register";
import { FakeRuntime } from "../../src/runtime/fake-runtime";
import type { PluginContext, SceneEditorPlugin } from "../../src/plugins/plugin";

const ORIGINAL_FACTORY = SceneEditorElement.runtimeFactory;

async function connect(fake: FakeRuntime): Promise<SceneEditorElement> {
  SceneEditorElement.runtimeFactory = () => fake;
  const el = document.createElement("scene-editor") as SceneEditorElement;
  document.body.appendChild(el);
  await el.ready;
  return el;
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

describe("<scene-editor> plugin seam (el.use → PluginHost)", () => {
  it("installs a plugin queued before connect and disposes it on unuse", async () => {
    const fake = new FakeRuntime();
    const contexts: PluginContext[] = [];
    const events: string[] = [];

    const el = document.createElement("scene-editor") as SceneEditorElement;
    el.use({
      id: "seam-queued",
      install(context) {
        contexts.push(context);
        context.addDisposer(() => events.push("disposer"));
        return () => events.push("uninstall");
      },
    });

    SceneEditorElement.runtimeFactory = () => fake;
    document.body.appendChild(el);
    await el.ready;

    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.runtime).toBe(fake);
    expect(contexts[0]!.editor.canUndo).toBe(false);
    expect(contexts[0]!.editor.selectedIds).toEqual([]);

    el.unuse("seam-queued");
    expect(events).toEqual(["uninstall", "disposer"]);
  });

  it("installs a plugin added after ready and runs its disposer on disconnect", async () => {
    const fake = new FakeRuntime();
    const el = await connect(fake);
    const events: string[] = [];
    const late: SceneEditorPlugin = {
      id: "seam-late",
      install(context) {
        context.addDisposer(() => events.push("late-disposer"));
        context.on("selection-change", () => events.push("selection"));
      },
    };
    el.use(late);
    el.selectObject("anything");
    expect(events).toContain("selection");

    el.remove();
    await Promise.resolve();
    expect(events).toContain("late-disposer");
  });
});
