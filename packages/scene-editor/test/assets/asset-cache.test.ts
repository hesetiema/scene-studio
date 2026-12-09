// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AssetCache } from "../../src/assets/asset-cache";
import { AssetError, AssetErrorCode } from "../../src/assets/asset-error";

// Minimal GLTFLoader-like stub for the adapter boundary
function makeFakeGltfLoader() {
  return {
    loadAsync: vi.fn(async (url: string) => ({
      scene: { isObject3D: true, uuid: `loaded:${url}`, clone: () => ({ isObject3D: true, uuid: `clone:${url}` }) },
    })),
    setDRACOLoader: vi.fn(),
    setKTX2Loader: vi.fn(),
  };
}

describe("AssetCache (D11/D12)", () => {
  it("caches by assetId — second retain reuses the same entry", async () => {
    const load = vi.fn(async () => ({ scene: { uuid: "s" } }));
    const cache = new AssetCache(load);
    const a = await cache.retain("asset-1");
    const b = await cache.retain("asset-1");
    expect(a).toBe(b);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("refcount increments on retain and decrements on release; evicts at 0", async () => {
    const load = vi.fn(async () => ({ scene: { uuid: "s" } }));
    const cache = new AssetCache(load);
    await cache.retain("asset-1");
    await cache.retain("asset-1");
    cache.release("asset-1");
    expect(cache.has("asset-1")).toBe(true);
    cache.release("asset-1");
    expect(cache.has("asset-1")).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("reload after eviction hits the loader again", async () => {
    const load = vi.fn(async () => ({ scene: { uuid: "s" } }));
    const cache = new AssetCache(load);
    await cache.retain("asset-1");
    cache.release("asset-1");
    await cache.retain("asset-1");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("parallel retain of same id collapses to one load", async () => {
    const load = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 1));
      return { scene: { uuid: "s" } };
    });
    const cache = new AssetCache(load);
    const [a, b] = await Promise.all([cache.retain("asset-1"), cache.retain("asset-1")]);
    expect(a).toBe(b);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("preserves loader-classified AssetError codes (resolve vs load)", async () => {
    const cache = new AssetCache(async (assetId) => {
      throw new AssetError(AssetErrorCode.ResolveFailed, `Failed to resolve asset: ${assetId}`, {
        detail: { assetId },
      });
    });
    await expect(cache.retain("secret")).rejects.toMatchObject({
      code: AssetErrorCode.ResolveFailed,
      detail: { assetId: "secret" },
    });
    // a failed entry must not leak into the cache
    expect(cache.has("secret")).toBe(false);
  });

  it("wraps untyped loader failures as LoadFailed", async () => {
    const cache = new AssetCache(async () => {
      throw new Error("network");
    });
    await expect(cache.retain("asset-1")).rejects.toMatchObject({
      code: AssetErrorCode.LoadFailed,
      detail: { assetId: "asset-1" },
    });
  });

  it("clear() drops everything", async () => {
    const load = vi.fn(async () => ({ scene: { uuid: "s" } }));
    const cache = new AssetCache(load);
    await cache.retain("asset-1");
    cache.clear();
    expect(cache.has("asset-1")).toBe(false);
  });

  it("disposes in-flight asset when clear() runs before load settles", async () => {
    let resolveLoad!: (asset: { scene: unknown; dispose: () => void }) => void;
    const dispose = vi.fn();
    const cache = new AssetCache(
      () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    );

    const pending = cache.retain("a");
    cache.clear();
    resolveLoad({ scene: { uuid: "s" }, dispose });
    await pending;

    expect(dispose).toHaveBeenCalledTimes(1);
    expect(cache.has("a")).toBe(false);
  });

  it("stale rejection does not evict a newer entry for the same id", async () => {
    let rejectFirst!: (err: Error) => void;
    let calls = 0;
    const cache = new AssetCache(async () => {
      calls += 1;
      if (calls === 1) {
        return new Promise((_, reject) => {
          rejectFirst = reject;
        });
      }
      return { scene: { uuid: "second" } };
    });

    const first = cache.retain("a");
    cache.clear();
    const second = await cache.retain("a");
    expect(second.scene).toEqual({ uuid: "second" });

    rejectFirst(new Error("stale failure"));
    await expect(first).rejects.toThrow(/Failed to load asset/);
    expect(cache.has("a")).toBe(true);
    expect(cache.refCount("a")).toBe(1);
  });
});

describe("AssetError (D6)", () => {
  it("carries AssetErrorCode and assetId detail", () => {
    const err = new AssetError(AssetErrorCode.LoadFailed, "load failed", {
      detail: { assetId: "a1", url: "/a.gltf" },
    });
    expect(err.name).toBe("SceneEditorAssetError");
    expect(err.code).toBe(AssetErrorCode.LoadFailed);
    expect(err.detail).toMatchObject({ assetId: "a1" });
  });
});
