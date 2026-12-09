// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SceneEditorElement } from "../../src/element/scene-editor-element";
import { defineSceneEditor } from "../../src/element/register";
import { FakeRuntime } from "../../src/runtime/fake-runtime";
import type { AssetResolver } from "../../src/assets/resolver-asset-loader";
import { AssetErrorCode } from "../../src/assets/asset-error";
import { SceneEditorError, SceneErrorCode } from "../../src/core/events/errors";

const ORIGINAL_FACTORY = SceneEditorElement.runtimeFactory;
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

let created = 0;
let revoked: string[] = [];

function file(name: string, content: string): File {
  return new File([content], name);
}

interface Harness {
  el: SceneEditorElement;
  fake: FakeRuntime;
  resolver: () => AssetResolver | undefined;
}

function makeElement(): Harness {
  const fake = new FakeRuntime();
  let captured: AssetResolver | undefined;
  SceneEditorElement.runtimeFactory = (_canvas, options) => {
    captured = options?.assetResolver;
    return fake;
  };
  const el = document.createElement("scene-editor") as SceneEditorElement;
  return { el, fake, resolver: () => captured };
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
  created = 0;
  revoked = [];
  URL.createObjectURL = ((_blob: Blob) => `blob:test-${++created}`) as typeof URL.createObjectURL;
  URL.revokeObjectURL = ((url: string) => {
    revoked.push(url);
  }) as typeof URL.revokeObjectURL;
});

afterEach(() => {
  SceneEditorElement.runtimeFactory = ORIGINAL_FACTORY;
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
});

describe("loadFiles", () => {
  it("synthesizes a preview document and resolves its asset through the bundle", async () => {
    const { el, fake, resolver } = makeElement();
    await connected(el);

    await el.loadFiles([file("Fox.glb", "glb-bytes")]);

    const doc = fake.calls.loadDocument.at(-1)!;
    expect(doc.objects).toHaveLength(1);
    expect(doc.objects[0]).toMatchObject({
      assetId: "upload-1-Fox.glb",
      name: "Fox",
      id: "upload-1-Fox.glb-mesh",
    });
    // Preview baseline, not editor defaults: no grid, model-viewer framing.
    expect(doc.view.environment.gridVisible).toBe(false);
    expect(doc.view.camera.fov).toBe(30);
    // The reserved id resolves to the Blob URL the bundle created.
    await expect(resolver()!.resolve("upload-1-Fox.glb")).resolves.toBe("blob:test-1");
    // A host did not hand us a document: this is a viewer.
    expect(el.mode).toBe("viewer");
  });

  it("revokes the previous bundle on the next load, not before", async () => {
    const { el } = makeElement();
    await connected(el);

    await el.loadFiles([file("Fox.glb", "one")]);
    expect(revoked).toEqual([]);

    await el.loadFiles([file("Fox.glb", "two")]);
    expect(revoked).toEqual(["blob:test-1"]);
  });

  it("revokes on disconnect", async () => {
    const { el } = makeElement();
    await connected(el);
    await el.loadFiles([file("Fox.glb", "one")]);

    el.remove();
    expect(revoked).toEqual(["blob:test-1"]);
  });

  it("rejects an unsupported drop without touching the document", async () => {
    const { el, fake } = makeElement();
    await connected(el);
    const before = fake.calls.loadDocument.length;

    await expect(el.loadFiles([file("notes.txt", "hi")])).rejects.toMatchObject({
      code: AssetErrorCode.UnsupportedFormat,
    });
    expect(fake.calls.loadDocument).toHaveLength(before);
  });

  it("resolves the uploaded asset even when the host owns a resolver", async () => {
    const { el, fake, resolver } = makeElement();
    const host = { resolve: vi.fn(async (id: string) => `/assets/${id}.glb`) };
    el.assetResolver = host;
    await connected(el);

    await el.loadFiles([file("Fox.glb", "glb-bytes")]);

    expect(await resolver()!.resolve("upload-1-Fox.glb")).toBe("blob:test-1");
    // The host table never saw the element's private id.
    expect(host.resolve).not.toHaveBeenCalled();
    // ...and host ids still go to the host.
    await expect(resolver()!.resolve("fox")).resolves.toBe("/assets/fox.glb");
    expect(fake.calls.loadDocument.at(-1)!.objects[0]!.assetId).toBe("upload-1-Fox.glb");
  });

  it("keeps two drops of the same file name apart in the asset cache", async () => {    const { el, fake } = makeElement();
    await connected(el);

    await el.loadFiles([file("Fox.glb", "one")]);
    await el.loadFiles([file("Fox.glb", "two")]);

    const ids = fake.calls.loadDocument.map((doc) => doc.objects[0]!.assetId);
    expect(ids).toEqual(["upload-1-Fox.glb", "upload-2-Fox.glb"]);
    expect(created).toBe(2);
  });
});

describe("exportDocument", () => {
  it("serializes the current document through the runtime", async () => {
    const { el, fake } = makeElement();
    await connected(el);
    await el.loadFiles([file("Fox.glb", "glb-bytes")]);

    const blob = await el.exportDocument({ format: "obj" });

    expect(await blob.text()).toBe("fake-export");
    const call = fake.calls.exportDocument.at(-1)!;
    expect(call.format).toBe("obj");
    expect(call.doc.objects[0]!.assetId).toBe("upload-1-Fox.glb");
  });

  it("defaults to glb", async () => {
    const { el, fake } = makeElement();
    await connected(el);
    await el.loadFiles([file("Fox.glb", "glb-bytes")]);

    await el.exportDocument();

    expect(fake.calls.exportDocument.at(-1)!.format).toBe("glb");
  });

  it("rejects with a stable code when the runtime cannot export", async () => {
    const { el } = makeElement();
    await connected(el);
    // A custom runtime that only paints pixels: `exportDocument` is optional.
    Object.defineProperty(el.runtime, "exportDocument", { value: undefined });

    await expect(el.exportDocument()).rejects.toBeInstanceOf(SceneEditorError);
    await expect(el.exportDocument()).rejects.toMatchObject({ code: SceneErrorCode.Lifecycle });
  });

  it("blocks mutually exclusive edits and concurrent exports while exporting, then unlocks", async () => {
    const { el, fake } = makeElement();
    await connected(el);
    await el.loadDocument({
      schemaVersion: 6,
      sceneId: "export-lock",
      revision: 1,
      view: {
        camera: { position: [0, 2, 5], target: [0, 0, 0], fov: 45 },
        lights: {
          ambient: { color: "#ffffff", intensity: 0.5 },
          directional: { color: "#ffffff", intensity: 1, position: [5, 10, 5] },
        },
        environment: { background: "#000000", gridVisible: true },
      },
      objects: [
        {
          id: "box-1",
          type: "primitive",
          name: "Box 1",
          geometry: { kind: "box" },
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
    });

    let finishExport!: (blob: Blob) => void;
    fake.exportDocument = () =>
      new Promise<Blob>((resolve) => {
        finishExport = resolve;
      });

    expect(el.exporting).toBe(false);
    const pending = el.exportDocument({ format: "glb" });

    expect(el.exporting).toBe(true);
    expect(el.dataset.exporting).toBe("true");

    // Concurrent export is rejected.
    await expect(el.exportDocument({ format: "obj" })).rejects.toMatchObject({
      code: SceneErrorCode.Lifecycle,
    });

    // Mutating operations are blocked synchronously or via rejection.
    expect(() =>
      el.applyTransform(
        "box-1",
        { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        { position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      ),
    ).toThrow(SceneEditorError);
    expect(() => el.removeObject("box-1")).toThrow(SceneEditorError);
    expect(() => el.reparent("box-1", undefined)).toThrow(SceneEditorError);
    expect(() => el.setMaterial("box-1", { color: "#ff0000" })).toThrow(SceneEditorError);
    expect(() => el.undo()).toThrow(SceneEditorError);
    expect(() => el.redo()).toThrow(SceneEditorError);
    await expect(
      el.addObject({
        id: "box-2",
        type: "primitive",
        name: "Box 2",
        geometry: { kind: "box" },
        position: [2, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }),
    ).rejects.toMatchObject({ code: SceneErrorCode.Lifecycle });
    await expect(el.cloneObject("box-1")).rejects.toMatchObject({
      code: SceneErrorCode.Lifecycle,
    });
    await expect(el.loadDocument(el.getDocument())).rejects.toMatchObject({
      code: SceneErrorCode.Lifecycle,
    });

    // Runtime transform commits and canvas clicks are ignored while exporting.
    fake.events.emit("transform-commit", {
      id: "box-1",
      from: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      to: { position: [9, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    });
    expect(el.getDocument().objects[0]!.position).toEqual([0, 0, 0]);

    // Camera, view, display, lighting, and keyboard navigation are also locked while exporting.
    expect(() => el.setViewState(el.getViewState())).toThrow(SceneEditorError);
    expect(el.setCameraOrbit({ theta: 45 })).toBe(false);
    expect(el.setCameraTarget([1, 2, 3])).toBe(false);
    expect(el.setFieldOfView(30)).toBe(false);
    expect(el.setCameraByName("CamA")).toBe(false);
    expect(el.resetTurntableRotation(0)).toBe(false);
    expect(el.play()).toBe(false);
    expect(el.setMorphInfluence("box-1", 0, 0, 0.5)).toBe(false);

    const viewBefore = fake.calls.applyViewState.length;
    el.focus();
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    el.setAttribute("display-mode", "wireframe");
    el.setAttribute("explode", "0.5");
    el.setAttribute("exposure", "2");
    el.setAttribute("environment-image", "neutral");
    expect(fake.calls.applyViewState.length).toBe(viewBefore);

    // Finish export and verify editing unlocks.
    finishExport(new Blob(["ok"], { type: "model/gltf-binary" }));
    const blob = await pending;
    expect(await blob.text()).toBe("ok");
    expect(el.exporting).toBe(false);
    expect(el.dataset.exporting).toBeUndefined();

    el.applyTransform(
      "box-1",
      { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      { position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    );
    expect(el.getDocument().objects[0]!.position).toEqual([1, 0, 0]);
  });

  it("releases the export lock when the runtime export rejects", async () => {
    const { el, fake } = makeElement();
    await connected(el);
    await el.loadFiles([file("Fox.glb", "glb-bytes")]);

    fake.exportDocument = async () => {
      throw new Error("serializer crashed");
    };

    await expect(el.exportDocument()).rejects.toThrow("serializer crashed");
    expect(el.exporting).toBe(false);
    expect(el.dataset.exporting).toBeUndefined();
  });
});
