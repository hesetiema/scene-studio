import { describe, expect, it, vi } from "vitest";
import {
  createResolverAssetLoader,
  isResolvedAssetHandle,
  resolvedAssetUrl,
  type ResolvedAssetHandle,
} from "../../src/assets/resolver-asset-loader";
import { AssetCache } from "../../src/assets/asset-cache";
import { AssetError, AssetErrorCode } from "../../src/assets/asset-error";
import type { MinimalGltfLoader } from "../../src/assets/gltf-asset-loader";
import {
  BatchTransformCommand,
  type AnimationRuntimePort,
  type CameraRuntimePort,
  type ExportRuntimePort,
  type InteractionRuntimePort,
  type PresentationRuntimePort,
  type RuntimeContract,
  type SceneRuntimePort,
} from "../../src/index";

function stubGltf(name = "m"): MinimalGltfLoader {
  return {
    loadAsync: vi.fn(async (url: string) => ({
      scene: {
        isObject3D: true,
        uuid: `${name}:${url}`,
        clone: () => ({ isObject3D: true, uuid: `clone:${name}:${url}` }),
      },
    })),
  };
}

describe("createResolverAssetLoader (AssetResolver contract)", () => {
  it("resolves assetId → URL then loads glTF", async () => {
    const resolve = vi.fn(async (id: string) => `https://cdn.example/${id}.glb`);
    const gltfLoader = stubGltf();
    const load = createResolverAssetLoader({ resolver: { resolve }, gltfLoader });
    const asset = await load("hero");
    expect(resolve).toHaveBeenCalledWith("hero");
    expect(gltfLoader.loadAsync).toHaveBeenCalledWith("https://cdn.example/hero.glb");
    expect(asset.scene).toBeDefined();
  });

  it("accepts URL objects from resolver", async () => {
    const gltfLoader = stubGltf();
    const load = createResolverAssetLoader({
      resolver: { resolve: async () => new URL("https://cdn.example/x.gltf") },
      gltfLoader,
    });
    await load("x");
    expect(gltfLoader.loadAsync).toHaveBeenCalledWith("https://cdn.example/x.gltf");
  });

  it("wraps resolver failure as AssetErrorCode.AssetResolveFailed", async () => {
    const load = createResolverAssetLoader({
      resolver: {
        resolve: async () => {
          throw new Error("403");
        },
      },
      gltfLoader: stubGltf(),
    });
    try {
      await load("secret");
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(AssetError);
      expect((err as AssetError).code).toBe(AssetErrorCode.ResolveFailed);
      expect((err as AssetError).detail).toMatchObject({ assetId: "secret" });
    }
  });

  it("wraps glTF load failure as AssetErrorCode.LoadFailed", async () => {
    const gltfLoader: MinimalGltfLoader = {
      loadAsync: async () => {
        throw new Error("network");
      },
    };
    const load = createResolverAssetLoader({
      resolver: { resolve: async (id) => `/a/${id}.glb` },
      gltfLoader,
    });
    try {
      await load("a");
      expect.unreachable("should throw");
    } catch (err) {
      expect((err as AssetError).code).toBe(AssetErrorCode.LoadFailed);
    }
  });

  it("reads decoders before every load, so late assignment still lands", async () => {
    const setDRACOLoader = vi.fn();
    const setKTX2Loader = vi.fn();
    const setMeshoptDecoder = vi.fn();
    const gltfLoader = stubGltf();
    Object.assign(gltfLoader, { setDRACOLoader, setKTX2Loader, setMeshoptDecoder });

    // Nothing assigned yet — the element's properties are still null.
    const decoders: { dracoLoader?: unknown; ktx2Loader?: unknown; meshoptDecoder?: unknown } = {};
    const load = createResolverAssetLoader({
      resolver: { resolve: async (id) => `/a/${id}.glb` },
      gltfLoader,
      decoders: () => decoders,
    });

    // Assigned after the pipeline was built, the way a host sets them before `src`.
    decoders.dracoLoader = { kind: "draco" };
    decoders.ktx2Loader = { kind: "ktx2" };
    decoders.meshoptDecoder = { kind: "meshopt" };
    await load("a");

    expect(setDRACOLoader).toHaveBeenCalledWith({ kind: "draco" });
    expect(setKTX2Loader).toHaveBeenCalledWith({ kind: "ktx2" });
    expect(setMeshoptDecoder).toHaveBeenCalledWith({ kind: "meshopt" });
  });

  it("leaves decoders untouched when the bundle is empty", async () => {
    const setDRACOLoader = vi.fn();
    const gltfLoader = stubGltf();
    Object.assign(gltfLoader, { setDRACOLoader });

    const load = createResolverAssetLoader({
      resolver: { resolve: async (id) => `/a/${id}.glb` },
      gltfLoader,
      decoders: () => ({}),
    });
    await load("a");

    // three keeps whatever it already had; we never clear a decoder.
    expect(setDRACOLoader).not.toHaveBeenCalled();
  });

  it("pushes with-credentials onto the loader before every fetch", async () => {    const setWithCredentials = vi.fn();
    const gltfLoader = stubGltf();
    Object.assign(gltfLoader, { setWithCredentials });

    let credentials = false;
    const load = createResolverAssetLoader({
      resolver: { resolve: async (id) => `/a/${id}.glb` },
      gltfLoader,
      withCredentials: () => credentials,
    });

    await load("a");
    expect(setWithCredentials).toHaveBeenLastCalledWith(false);

    // The element reads its attribute at load time, so a later toggle applies
    // to the next fetch without rebuilding the pipeline.
    credentials = true;
    await load("b");
    expect(setWithCredentials).toHaveBeenLastCalledWith(true);
  });

  it("turns a missing Draco decoder into an actionable message", async () => {
    // three's own text names an API, not a fix; the element paints this string
    // in its error slot, so it has to say what the host can actually do.
    const load = createResolverAssetLoader({
      resolver: { resolve: async (id) => `/a/${id}.glb` },
      gltfLoader: {
        loadAsync: async () => {
          throw new Error("THREE.GLTFLoader: No DRACOLoader instance provided.");
        },
      },
    });

    await expect(load("compressed")).rejects.toThrow(
      /uses Draco-compressed geometry[\s\S]*decoder-path/,
    );
  });

  it("turns a missing KTX2 transcoder into an actionable message", async () => {
    const load = createResolverAssetLoader({
      resolver: { resolve: async (id) => `/a/${id}.glb` },
      gltfLoader: {
        loadAsync: async () => {
          throw new Error("THREE.KTX2Loader: Missing initialization with `.detectSupport( renderer )`.");
        },
      },
    });

    await expect(load("basis")).rejects.toThrow(/uses KTX2 textures[\s\S]*basis\//);
  });

  it("leaves unrelated failures free of decoder advice", async () => {
    const load = createResolverAssetLoader({
      resolver: { resolve: async (id) => `/a/${id}.glb` },
      gltfLoader: {
        loadAsync: async () => {
          throw new Error("404 Not Found");
        },
      },
    });

    // The resolved address is what failed, so it is what the message names.
    await expect(load("gone")).rejects.toThrow(/^Failed to load asset: \/a\/gone\.glb$/);
  });

  it("supports ResolvedAssetHandle with formatHint and releases lease idempotently on dispose", async () => {
    const release = vi.fn();
    const gltfLoader = stubGltf();
    const resolve = vi.fn(
      async (): Promise<ResolvedAssetHandle> => ({
        url: "blob:https://example.test/550e8400-e29b-41d4-a716-446655440000",
        formatHint: ".GLB",
        release,
      }),
    );

    const cache = new AssetCache(createResolverAssetLoader({ resolver: { resolve }, gltfLoader }));
    // Neither URL nor assetId carries an extension — explicit formatHint must win.
    const asset = await cache.retain("opfs-opaque-id");
    expect(asset.scene).toBeDefined();
    expect(release).not.toHaveBeenCalled();

    // Second retain shares the same entry; releasing once must keep the lease alive.
    await cache.retain("opfs-opaque-id");
    cache.release("opfs-opaque-id");
    expect(release).not.toHaveBeenCalled();

    // Final release drops refCount to 0 → disposes asset and releases the lease exactly once.
    cache.release("opfs-opaque-id");
    expect(release).toHaveBeenCalledTimes(1);

    // Manual double dispose stays idempotent.
    asset.dispose?.();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("releases ResolvedAssetHandle lease when format is unsupported or load fails", async () => {
    const releaseUnsupported = vi.fn();
    const loadUnsupported = createResolverAssetLoader({
      resolver: {
        resolve: async () => ({
          url: "blob:https://example.test/raw",
          formatHint: "fbx",
          release: releaseUnsupported,
        }),
      },
      gltfLoader: stubGltf(),
    });
    await expect(loadUnsupported("opaque")).rejects.toMatchObject({
      code: AssetErrorCode.UnsupportedFormat,
    });
    expect(releaseUnsupported).toHaveBeenCalledTimes(1);

    const releaseFailed = vi.fn();
    const loadFailed = createResolverAssetLoader({
      resolver: {
        resolve: async () => ({
          url: "blob:https://example.test/broken",
          formatHint: "glb",
          release: releaseFailed,
        }),
      },
      gltfLoader: {
        loadAsync: async () => {
          throw new Error("corrupt buffer");
        },
      },
    });
    await expect(loadFailed("opaque")).rejects.toMatchObject({
      code: AssetErrorCode.LoadFailed,
    });
    expect(releaseFailed).toHaveBeenCalledTimes(1);
  });

  it("forwards AbortSignal/context to resolver and releases lease if aborted mid-flight", async () => {
    const controller = new AbortController();
    const resolve = vi.fn(async (_id: string) => "https://cdn.example/a.glb");
    const loadPreAborted = createResolverAssetLoader({
      resolver: { resolve },
      gltfLoader: stubGltf(),
    });

    controller.abort(new Error("cancelled"));
    await expect(loadPreAborted("a", { signal: controller.signal })).rejects.toMatchObject({
      code: AssetErrorCode.LoadFailed,
      detail: { assetId: "a", aborted: true },
    });
    expect(resolve).not.toHaveBeenCalled();

    // Abort after resolve returns: must release the handle and skip gltfLoader.
    const midController = new AbortController();
    const releaseMid = vi.fn();
    const gltfLoader = stubGltf();
    const resolveMid = vi.fn(async (_id: string, ctx?: { signal?: AbortSignal }) => {
      expect(ctx?.signal).toBe(midController.signal);
      midController.abort();
      return {
        url: "blob:https://example.test/mid",
        formatHint: "glb",
        release: releaseMid,
      };
    });
    const loadMidAborted = createResolverAssetLoader({
      resolver: { resolve: resolveMid },
      gltfLoader,
    });

    await expect(loadMidAborted("b", { signal: midController.signal })).rejects.toMatchObject({
      code: AssetErrorCode.LoadFailed,
      detail: { assetId: "b", aborted: true },
    });
    expect(releaseMid).toHaveBeenCalledTimes(1);
    expect(gltfLoader.loadAsync).not.toHaveBeenCalled();
  });

  it("exposes helper guards and Phase 0 core exports cleanly", () => {
    const handle: ResolvedAssetHandle = { url: new URL("https://cdn.example/m.glb") };
    expect(isResolvedAssetHandle(handle)).toBe(true);
    expect(isResolvedAssetHandle("https://cdn.example/m.glb")).toBe(false);
    expect(resolvedAssetUrl(handle)).toBe("https://cdn.example/m.glb");
    expect(resolvedAssetUrl(new URL("https://cdn.example/n.glb"))).toBe("https://cdn.example/n.glb");
    expect(typeof BatchTransformCommand).toBe("function");

    // Compile-time check that RuntimeContract remains assignable to every capability port.
    type AssertAssignable<T, U extends T> = [T, U];
    type _CheckPorts = [
      AssertAssignable<SceneRuntimePort, RuntimeContract>,
      AssertAssignable<CameraRuntimePort, RuntimeContract>,
      AssertAssignable<InteractionRuntimePort, RuntimeContract>,
      AssertAssignable<PresentationRuntimePort, RuntimeContract>,
      AssertAssignable<AnimationRuntimePort, RuntimeContract>,
      AssertAssignable<ExportRuntimePort, RuntimeContract>,
    ];
    const _ok: _CheckPorts | null = null;
    expect(_ok).toBeNull();
  });

  it("loads .obj and .stl assets through lazy/injected loaders while preserving leases", async () => {
    const releaseObj = vi.fn();
    const objLoader = {
      loadAsync: vi.fn(async (url: string) => ({
        isObject3D: true,
        uuid: `obj:${url}`,
        clone: () => ({ isObject3D: true, uuid: `clone:obj:${url}` }),
      })),
      setWithCredentials: vi.fn(),
    };
    const loadObj = createResolverAssetLoader({
      resolver: {
        resolve: async () => ({
          url: "blob:https://example.test/mesh-obj",
          formatHint: "obj",
          release: releaseObj,
        }),
      },
      objLoader,
      withCredentials: () => true,
    });
    const objAsset = await loadObj("upload-1/part.obj");
    expect(objLoader.setWithCredentials).toHaveBeenCalledWith(true);
    expect(objLoader.loadAsync).toHaveBeenCalledWith("blob:https://example.test/mesh-obj");
    expect((objAsset.scene as { uuid: string }).uuid).toBe("obj:blob:https://example.test/mesh-obj");
    objAsset.dispose?.();
    expect(releaseObj).toHaveBeenCalledTimes(1);

    const releaseStl = vi.fn();
    const stlLoader = {
      loadAsync: vi.fn(async (url: string) => ({
        isObject3D: true,
        uuid: `stl:${url}`,
        clone: () => ({ isObject3D: true, uuid: `clone:stl:${url}` }),
      })),
    };
    const loadStl = createResolverAssetLoader({
      resolver: {
        resolve: async () => ({
          url: "blob:https://example.test/mesh-stl",
          release: releaseStl,
        }),
      },
      stlLoader,
    });
    const stlAsset = await loadStl("upload-2/bracket.stl");
    expect(stlLoader.loadAsync).toHaveBeenCalledWith("blob:https://example.test/mesh-stl");
    expect((stlAsset.scene as { uuid: string }).uuid).toBe("stl:blob:https://example.test/mesh-stl");
    stlAsset.dispose?.();
    expect(releaseStl).toHaveBeenCalledTimes(1);
  });
});
