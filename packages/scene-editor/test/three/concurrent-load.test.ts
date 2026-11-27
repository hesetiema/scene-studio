import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { AssetCache, type LoadedAsset } from "../../src/assets/asset-cache";
import { createObjectStore, type ObjectStoreOptions } from "../../src/three/viewer/object-store";
import { sceneDocument, sceneObject } from "../support/documents";

function makeStore(overrides: Partial<ObjectStoreOptions> = {}) {
  const scene = new THREE.Scene();
  const errors: Array<{ error: unknown; objectId: string }> = [];
  const store = createObjectStore({
    scene,
    assetCache: null,
    onAssetError: (error, dto) => errors.push({ error, objectId: dto.id }),
    ...overrides,
  });
  return { scene, store, errors };
}

function makeAsset(): LoadedAsset {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  const root = new THREE.Group();
  root.add(mesh);
  return { scene: root, animations: [] };
}

describe("concurrent asset loading", () => {
  it("loads multiple assets concurrently (up to 4 in parallel)", async () => {
    const inflightAtPeak: number[] = [];
    let inflight = 0;

    // Track concurrent inflight count per resolve tick.
    const loaderFn = vi.fn(async (_assetId: string): Promise<LoadedAsset> => {
      inflight++;
      inflightAtPeak.push(inflight);
      await Promise.resolve(); // yield to allow other concurrent loads to start
      inflight--;
      return makeAsset();
    });

    const cache = new AssetCache(loaderFn);
    const { store } = makeStore({ assetCache: cache });

    // 6 objects — more than the concurrency cap of 4 — each with an asset.
    const doc = sceneDocument({
      objects: Array.from({ length: 6 }, (_, i) =>
        sceneObject({ id: `obj-${i}`, type: "mesh", assetId: `asset-${i}` }),
      ),
    });

    await store.load(doc);

    // All 6 assets loaded.
    expect(loaderFn).toHaveBeenCalledTimes(6);
    // At least 2 assets were simultaneously in-flight (proving concurrency).
    expect(Math.max(...inflightAtPeak)).toBeGreaterThanOrEqual(2);
    // Never more than 4 (the CONCURRENCY cap).
    expect(Math.max(...inflightAtPeak)).toBeLessThanOrEqual(4);
  });

  it("reports monotonically increasing progress across concurrent loads", async () => {
    const asset = makeAsset();
    const cache = new AssetCache(async () => asset);
    const { store } = makeStore({ assetCache: cache });

    const doc = sceneDocument({
      objects: Array.from({ length: 4 }, (_, i) =>
        sceneObject({ id: `obj-${i}`, type: "mesh", assetId: `asset-${i}` }),
      ),
    });

    const progresses: number[] = [];
    await store.load(doc, (p) => progresses.push(p.totalProgress));

    // First report must be 0, last must be 1.
    expect(progresses[0]).toBe(0);
    expect(progresses[progresses.length - 1]).toBe(1);
    // Monotonically non-decreasing.
    for (let i = 1; i < progresses.length; i++) {
      expect(progresses[i]).toBeGreaterThanOrEqual(progresses[i - 1]!);
    }
  });

  it("partial success: one failed asset does not prevent the rest from loading", async () => {
    const good = makeAsset();
    const cache = new AssetCache(async (id) => {
      if (id === "fail-asset") throw new Error("intentional failure");
      return good;
    });
    const { store, errors } = makeStore({ assetCache: cache });

    const doc = sceneDocument({
      objects: [
        sceneObject({ id: "ok-1", type: "mesh", assetId: "good-asset" }),
        sceneObject({ id: "fail", type: "mesh", assetId: "fail-asset" }),
        sceneObject({ id: "ok-2", type: "mesh", assetId: "good-asset" }),
      ],
    });

    await store.load(doc);

    // Error recorded for the failed object.
    expect(errors).toHaveLength(1);
    expect(errors[0]!.objectId).toBe("fail");
    // The other two loaded successfully.
    expect(store.get("ok-1")).toBeDefined();
    expect(store.get("ok-2")).toBeDefined();
    expect(store.get("fail")).toBeUndefined();
  });
});
