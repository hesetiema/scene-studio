// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineSceneEditor, SceneEditorElement } from "../../src/element-entry";
import { FakeRuntime, createEmptyDocument, type SceneEditorPlugin } from "../../src/index";

defineSceneEditor();

describe("<scene-editor> StrictMode reconnect & per-instance DX", () => {
  const mounted: SceneEditorElement[] = [];

  afterEach(() => {
    for (const el of mounted.splice(0)) el.remove();
  });

  it("re-installs plugins across disconnect → reconnect (React StrictMode double-mount)", async () => {
    const install = vi.fn();
    const uninstall = vi.fn();
    const plugin: SceneEditorPlugin = {
      id: "strict-mode-plugin",
      install(ctx) {
        install();
        ctx.addDisposer(uninstall);
      },
    };

    const el = document.createElement("scene-editor") as SceneEditorElement;
    el.runtimeFactory = () => new FakeRuntime();
    el.use(plugin);

    // Mount 1
    document.body.appendChild(el);
    mounted.push(el);
    await el.ready;
    expect(install).toHaveBeenCalledTimes(1);
    expect(uninstall).toHaveBeenCalledTimes(0);

    // StrictMode unmount 1
    el.remove();
    expect(uninstall).toHaveBeenCalledTimes(1);

    // StrictMode mount 2: plugin must be re-installed automatically
    document.body.appendChild(el);
    await el.ready;
    expect(install).toHaveBeenCalledTimes(2);

    // Explicit unuse prevents future re-installs
    el.unuse("strict-mode-plugin");
    expect(uninstall).toHaveBeenCalledTimes(2);
    el.remove();
    document.body.appendChild(el);
    await el.ready;
    expect(install).toHaveBeenCalledTimes(2);
  });

  it("exposes canUndo/canRedo, boolean undo/redo, setTransformMode, duration, and typed removeEventListener", async () => {
    const rt = new FakeRuntime();
    const el = document.createElement("scene-editor") as SceneEditorElement;
    el.runtimeFactory = () => rt;
    document.body.appendChild(el);
    mounted.push(el);
    await el.ready;
    await el.loadDocument(createEmptyDocument({ sceneId: "dx" }));

    expect(el.canUndo).toBe(false);
    expect(el.canRedo).toBe(false);
    expect(el.undo()).toBe(false);
    expect(el.redo()).toBe(false);
    expect(el.duration).toBe(0);

    el.setTransformMode("rotate");
    expect(rt.calls.setTransformMode).toEqual(["rotate"]);

    const onViewChange = vi.fn((_e: CustomEvent<{ view: unknown }>) => {});
    el.addEventListener("view-change", onViewChange);
    el.removeEventListener("view-change", onViewChange);
  });
});
