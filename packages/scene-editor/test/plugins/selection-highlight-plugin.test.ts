// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach, beforeAll } from "vitest";
import * as THREE from "three";
import { SceneEditorElement } from "../../src/element/scene-editor-element";
import { defineSceneEditor } from "../../src/element/register";
import { FakeRuntime } from "../../src/runtime/fake-runtime";
import { createSelectionHighlightPlugin } from "../../src/three/selection-highlight-plugin";

const ORIGINAL_FACTORY = SceneEditorElement.runtimeFactory;

describe("createSelectionHighlightPlugin", () => {
  beforeAll(() => {
    defineSceneEditor();
  });

  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    SceneEditorElement.runtimeFactory = ORIGINAL_FACTORY;
  });

  it("adds a BoxHelper without mutating shared material emissive", async () => {
    const scene = new THREE.Scene();
    const sharedMat = new THREE.MeshStandardMaterial({ color: 0x334455, emissive: 0x000000 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat);
    scene.add(mesh);

    const fake = new FakeRuntime();
    Object.assign(fake, {
      scene,
      getObjectById: (id: string) => (id === "box-1" ? mesh : undefined),
    });

    SceneEditorElement.runtimeFactory = () => fake;
    const el = document.createElement("scene-editor") as SceneEditorElement;
    document.body.appendChild(el);
    await el.ready;

    el.use(createSelectionHighlightPlugin({ color: 0x00ff00 }));
    fake.events.emit("selection-change", { ids: ["box-1"] });

    // A BoxHelper was added to the scene.
    const helpers = scene.children.filter((c) => c instanceof THREE.BoxHelper);
    expect(helpers).toHaveLength(1);
    // Shared material emissive was NOT mutated.
    expect(sharedMat.emissive.getHex()).toBe(0x000000);

    // Deselect removes and disposes the BoxHelper.
    const disposeSpy = vi.spyOn(helpers[0]!, "dispose");
    const updateSpy = vi.spyOn(helpers[0]!, "update");
    fake.events.emit("transform-commit", {
      id: "box-1",
      from: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      to: { position: [2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    });
    expect(updateSpy).toHaveBeenCalledTimes(1);

    fake.events.emit("selection-change", { ids: [] });
    expect(scene.children.filter((c) => c instanceof THREE.BoxHelper)).toHaveLength(0);
    expect(disposeSpy).toHaveBeenCalledTimes(1);

    el.remove();
  });
});
