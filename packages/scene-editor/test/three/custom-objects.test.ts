import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { SceneEditorError, SceneErrorCode } from "../../src/core/events/errors";
import {
  createObjectStore,
  type ObjectStoreOptions,
} from "../../src/three/viewer/object-store";
import type { ObjectFactory } from "../../src/runtime/runtime-contract";
import { sceneDocument, sceneObject } from "../support/documents";

/**
 * `custom` objects (schema v6): the document names a factory, the host supplies
 * it, the store owns the transform/picking/parenting like any other object.
 *
 * The interesting failures are all "loud, but only for that object": `load`
 * keeps the rest of the document, `add` rejects so the editing command rolls
 * back. Both are pinned here.
 */

function makeStore(overrides: Partial<ObjectStoreOptions> = {}) {
  const scene = new THREE.Scene();
  const errors: unknown[] = [];
  const store = createObjectStore({
    scene,
    assetCache: null,
    onAssetError: (error) => errors.push(error),
    ...overrides,
  });
  return { scene, store, errors };
}

function customDto(id = "custom-1", factory = "water-surface") {
  return sceneObject({
    id,
    type: "custom",
    name: "Water",
    factory,
    params: { segments: 4 },
    position: [1, 2, 3],
    rotation: [0, 0.5, 0],
    scale: [2, 2, 2],
  });
}

describe("object store — custom objects", () => {
  it("mounts the factory's object and applies the document transform", async () => {
    const built = new THREE.Mesh(new THREE.PlaneGeometry(1, 1));
    built.name = "from-factory";
    const factories = new Map<string, ObjectFactory>([["water-surface", () => built]]);
    const { store, scene } = makeStore({ objectFactories: factories });

    await store.load(sceneDocument({ objects: [customDto()] }));

    const object = store.get("custom-1");
    expect(object).toBe(built);
    // The document owns the transform, not the factory (D3).
    expect(object!.position.toArray()).toEqual([1, 2, 3]);
    expect(object!.rotation.y).toBeCloseTo(0.5);
    expect(object!.scale.toArray()).toEqual([2, 2, 2]);
    // The DTO's name wins: the document is the source of truth for the object.
    expect(object!.name).toBe("Water");
    // Picking addresses the root and every child through userData.
    expect(object!.userData.sceneObjectId).toBe("custom-1");
    expect(scene.children).toContain(built);
  });

  it("disposes a factory-owned object on remove, and leaves a bare Object3D alone", async () => {
    const dispose = vi.fn();
    const hostOwned = new THREE.Group();
    const factories = new Map<string, ObjectFactory>([
      ["disposed", () => ({ object: new THREE.Group(), dispose })],
      ["host-owned", () => hostOwned],
    ]);
    const { store } = makeStore({ objectFactories: factories });

    await store.load(
      sceneDocument({
        objects: [customDto("custom-a", "disposed"), customDto("custom-b", "host-owned")],
      }),
    );

    // Removing the wrapper object runs the factory's disposer exactly once.
    store.remove("custom-a");
    expect(dispose).toHaveBeenCalledTimes(1);

    // The bare Object3D is still the store's object and still mounted…
    expect(store.get("custom-b")).toBe(hostOwned);
    expect(hostOwned.parent).not.toBeNull();

    // …and unmounting it detaches it without disposing anything the SDK does
    // not own (there is nothing to call).
    store.remove("custom-b");
    expect(hostOwned.parent).toBeNull();
  });

  it("reports a missing factory per object and keeps the rest of the document", async () => {
    const { store, errors } = makeStore();
    await store.load(
      sceneDocument({
        objects: [customDto("missing", "not-registered"), sceneObject({ id: "plain-box" })],
      }),
    );

    expect(errors).toHaveLength(1);
    const error = errors[0] as SceneEditorError;
    expect(error.code).toBe(SceneErrorCode.Validation);
    expect(error.message).toContain('No object factory registered for "not-registered"');
    expect(error.detail).toMatchObject({ objectId: "missing", factory: "not-registered" });
    // The built-in object still mounted: partial success, not a dead document.
    expect(store.get("plain-box")).toBeDefined();
    expect(store.get("missing")).toBeUndefined();
  });

  it("rejects `add` for a missing factory so the editing command rolls back", async () => {
    const { store } = makeStore();
    await expect(store.add(customDto("missing", "nope"))).rejects.toBeInstanceOf(
      SceneEditorError,
    );
    expect(store.get("missing")).toBeUndefined();
  });

  it("rejects a factory that returns something other than an Object3D", async () => {
    const factories = new Map<string, ObjectFactory>([["broken", () => ({ nope: true })]]);
    const { store, errors } = makeStore({ objectFactories: factories });

    await store.load(sceneDocument({ objects: [customDto("custom-1", "broken")] }));

    expect(errors).toHaveLength(1);
    expect((errors[0] as SceneEditorError).message).toContain("did not return an Object3D");
    expect(store.get("custom-1")).toBeUndefined();
  });
});
