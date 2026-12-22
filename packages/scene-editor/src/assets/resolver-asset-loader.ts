import { AssetError, AssetErrorCode, describeAsset } from "./asset-error";
import { disposeAssetScene } from "./asset-dispose";
import { assetFormatHint } from "./format";
import type { AssetLoadContext, LoadedAsset } from "./asset-cache";
import {
  applyGltfDecoders,
  decoderHint,
  loadGltfScene,
  type GltfDecoders,
  type MinimalGltfLoader,
} from "./gltf-asset-loader";
import { collectMaterialVariants } from "./material-variants";
import { inspectModel, normalizeAssetRoot } from "./asset-normalize";

/**
 * Rich resolution handle returned by a host `AssetResolver` when the resolved
 * URL owns a lifecycle (e.g. a disk-backed OPFS `File` wrapped in a `blob:` URL
 * plus a Web Lock read lease).
 *
 * `release()` is called idempotently when the loaded asset is disposed (when
 * `AssetCache` refCount hits 0) or if loading fails/aborts after resolution.
 */
export interface ResolvedAssetHandle {
  readonly url: string | URL;
  /** Optional format override (e.g. `"glb"` or `"gltf"`) for extensionless URLs. */
  readonly formatHint?: string;
  /** Idempotent cleanup hook for revoking Blob URLs and releasing storage leases. */
  release?(): void;
}

/** Per-resolve context forwarded from `AssetCache.retain()` (progress + cancellation). */
export type AssetResolveContext = AssetLoadContext;

/** Host-provided URL or lease-backed handle resolution (design §10). SDK never hardcodes asset paths. */
export interface AssetResolver {
  resolve(
    assetId: string,
    context?: AssetResolveContext,
  ): Promise<string | URL | ResolvedAssetHandle>;
}

/** Type guard for lease-backed `ResolvedAssetHandle` return values. */
export function isResolvedAssetHandle(
  value: string | URL | ResolvedAssetHandle,
): value is ResolvedAssetHandle {
  return typeof value === "object" && value !== null && "url" in value;
}

/** Extract a string URL from any `AssetResolver.resolve()` result. */
export function resolvedAssetUrl(value: string | URL | ResolvedAssetHandle): string {
  const raw = isResolvedAssetHandle(value) ? value.url : value;
  return typeof raw === "string" ? raw : raw.href;
}

function normalizeFormatHint(hint: string | undefined): string | null {
  if (!hint) return null;
  const cleaned = hint.trim().toLowerCase().replace(/^\./, "");
  return cleaned.length > 0 ? cleaned : null;
}

function createAbortError(assetId: string, signal: AbortSignal): AssetError {
  return new AssetError(AssetErrorCode.LoadFailed, `Asset load aborted: ${assetId}`, {
    cause: signal.reason,
    detail: { assetId, aborted: true },
  });
}

export interface MinimalObjLoader {
  loadAsync(url: string, onProgress?: (event: ProgressEvent) => void): Promise<unknown>;
  setWithCredentials?(value: boolean): unknown;
}

export interface MinimalStlLoader {
  loadAsync(url: string, onProgress?: (event: ProgressEvent) => void): Promise<unknown>;
  setWithCredentials?(value: boolean): unknown;
}

export interface ResolverAssetLoaderOptions {
  resolver: AssetResolver;
  gltfLoader?: MinimalGltfLoader;
  objLoader?: MinimalObjLoader;
  stlLoader?: MinimalStlLoader;
  dracoLoader?: unknown;
  ktx2Loader?: unknown;
  /**
   * Read before every load. The element passes a getter over its own decoder
   * properties, so a host can assign a decoder after `connect` and still have
   * the next `src` load use it.
   */
  decoders?: () => GltfDecoders;
  /**
   * `with-credentials`, read before every load. three's GLTFLoader forwards the
   * flag to the FileLoaders it uses for buffers and textures, so one switch
   * covers the whole asset (model-viewer's attribute has the same scope).
   */
  withCredentials?: () => boolean;
  /**
   * Automatically center models on X/Z, rest on ground Y = 0, and rescale models
   * outside `[0.2, 10]` world units to `targetSize` inside an identity wrapper.
   * @default false
   */
  normalize?: boolean;
  /** Target max dimension when `normalize: true`. @default 2.5 */
  targetSize?: number;
  /** Attach `ModelMetadata` (vertex/triangle/mesh counts + AABB) to `LoadedAsset.metadata`. @default false */
  inspectMetadata?: boolean;
}

/**
 * AssetLoader that: assetId → AssetResolver.resolve → glTF load.
 * Resolve failures → AssetResolveFailed; load failures → LoadFailed (D6).
 */
export function createResolverAssetLoader(options: ResolverAssetLoaderOptions) {
  const { resolver, gltfLoader } = options;
  if (gltfLoader) {
    applyGltfDecoders(gltfLoader, {
      dracoLoader: options.dracoLoader,
      ktx2Loader: options.ktx2Loader,
    });
  }

  return async function loadResolvedAsset(
    assetId: string,
    context?: AssetLoadContext,
  ): Promise<LoadedAsset> {
    if (context?.signal?.aborted) {
      throw createAbortError(assetId, context.signal);
    }

    let resolved: string | URL | ResolvedAssetHandle;
    try {
      resolved = context
        ? await resolver.resolve(assetId, context)
        : await resolver.resolve(assetId);
    } catch (cause) {
      throw new AssetError(
        AssetErrorCode.ResolveFailed,
        `Failed to resolve asset: ${assetId}`,
        { cause, detail: { assetId } },
      );
    }

    const url = resolvedAssetUrl(resolved);
    const explicitHint = isResolvedAssetHandle(resolved)
      ? normalizeFormatHint(resolved.formatHint)
      : null;

    let released = false;
    const releaseOnce = (): void => {
      if (released) return;
      released = true;
      if (isResolvedAssetHandle(resolved)) {
        try {
          resolved.release?.();
        } catch {
          // lease release is best-effort
        }
      }
    };

    if (context?.signal?.aborted) {
      releaseOnce();
      throw createAbortError(assetId, context.signal);
    }

    // Explicit handle hint wins; otherwise check URL first, then asset id.
    const ext = explicitHint ?? assetFormatHint(url, assetId);
    if (ext !== "glb" && ext !== "gltf" && ext !== "obj" && ext !== "stl") {
      releaseOnce();
      throw new AssetError(
        AssetErrorCode.UnsupportedFormat,
        `Unsupported asset format: ${ext ?? "(none)"} for ${describeAsset(assetId, url)}`,
        { detail: { assetId, url, ext } },
      );
    }

    let sceneData: { scene: unknown; animations?: unknown[] };
    try {
      const credentials = options.withCredentials?.();
      if (ext === "obj") {
        const loader =
          options.objLoader ??
          new (await import("three/examples/jsm/loaders/OBJLoader.js")).OBJLoader();
        if (credentials !== undefined) loader.setWithCredentials?.(credentials);
        const onProgress = context?.onProgress;
        const loaded = onProgress
          ? await loader.loadAsync(url, (ev) => {
              onProgress({ loaded: ev.loaded, total: ev.total });
            })
          : await loader.loadAsync(url);
        sceneData = { scene: loaded };
      } else if (ext === "stl") {
        const loader =
          options.stlLoader ??
          new (await import("three/examples/jsm/loaders/STLLoader.js")).STLLoader();
        if (credentials !== undefined) loader.setWithCredentials?.(credentials);
        const onProgress = context?.onProgress;
        const loaded = onProgress
          ? await loader.loadAsync(url, (ev) => {
              onProgress({ loaded: ev.loaded, total: ev.total });
            })
          : await loader.loadAsync(url);
        if (
          loaded &&
          typeof loaded === "object" &&
          (loaded as { isObject3D?: boolean }).isObject3D
        ) {
          sceneData = { scene: loaded };
        } else {
          const THREE = await import("three");
          const geometry = loaded as import("three").BufferGeometry;
          geometry.computeVertexNormals?.();
          const material = new THREE.MeshStandardMaterial({
            color: 0xb0b8c4,
            roughness: 0.55,
            metalness: 0.1,
          });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          const group = new THREE.Group();
          group.name = "stl-root";
          group.add(mesh);
          sceneData = { scene: group };
        }
      } else {
        if (!gltfLoader) throw new Error("gltfLoader not provided");
        // Decoders can be assigned after this loader was built; re-apply each load.
        applyGltfDecoders(gltfLoader, options.decoders?.());
        // Same for credentials: the element reads its attribute at load time, so
        // toggling `with-credentials` affects the next fetch without a rebuild.
        if (credentials !== undefined) gltfLoader.setWithCredentials?.(credentials);
        sceneData = await loadGltfScene(gltfLoader, url, context?.onProgress);
      }
    } catch (cause) {
      releaseOnce();
      const hint = decoderHint(cause);
      throw new AssetError(
        AssetErrorCode.LoadFailed,
        `Failed to load asset: ${describeAsset(assetId, url)}${hint ? ` — ${hint}` : ""}`,
        {
          cause,
          detail: { assetId, url },
        },
      );
    }

    let root = sceneData.scene as {
      name?: string;
      clone?: (recursive?: boolean) => unknown;
      isObject3D?: boolean;
      dispose?: () => void;
    };

    if (options.normalize && root?.isObject3D) {
      root = await normalizeAssetRoot(
        root as unknown as import("three").Object3D,
        options.targetSize ?? 2.5,
      );
    }

    if (context?.signal?.aborted) {
      try {
        disposeAssetScene(root);
      } finally {
        releaseOnce();
      }
      throw createAbortError(assetId, context.signal);
    }

    let variants: Awaited<ReturnType<typeof collectMaterialVariants>>;
    try {
      // KHR_materials_variants is not parsed by three; read it off the glTF JSON.
      // A host-replaced `loadGltfScene` may not hand back a parser at all.
      variants = await collectMaterialVariants(sceneData);
    } catch (cause) {
      try {
        disposeAssetScene(root);
      } finally {
        releaseOnce();
      }
      throw new AssetError(
        AssetErrorCode.LoadFailed,
        `Failed to load asset: ${describeAsset(assetId, url)}`,
        {
          cause,
          detail: { assetId, url },
        },
      );
    }

    if (context?.signal?.aborted) {
      try {
        disposeAssetScene(root, variants ?? undefined);
      } finally {
        releaseOnce();
      }
      throw createAbortError(assetId, context.signal);
    }

    const asset: LoadedAsset = {
      scene: root,
      ...(options.inspectMetadata && root?.isObject3D
        ? { metadata: inspectModel(root as unknown as import("three").Object3D) }
        : {}),
      dispose: () => {
        try {
          disposeAssetScene(root, asset.variants);
        } finally {
          releaseOnce();
        }
      },
    };
    // Forward clips: the resolver path is the one <scene-editor src> uses.
    if (sceneData.animations && sceneData.animations.length > 0) {
      asset.animations = sceneData.animations;
    }
    if (variants) asset.variants = variants;
    return asset;
  };
}
