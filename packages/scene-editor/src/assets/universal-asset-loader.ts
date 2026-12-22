import type * as THREE from "three";
import { AssetError, AssetErrorCode } from "./asset-error";
import { disposeAssetScene } from "./asset-dispose";
import {
  UNIVERSAL_SUPPORTED_FORMATS,
  detectFormatFromUrl,
  type Supported3DFormat,
} from "./format";
import { collectMaterialVariants } from "./material-variants";
import { inspectModel, normalizeAssetRoot, type ModelMetadata } from "./asset-normalize";
import type { LoadedAsset } from "./asset-cache";

export { UNIVERSAL_SUPPORTED_FORMATS, detectFormatFromUrl, type Supported3DFormat };
export { inspectModel, type ModelMetadata };

export interface UniversalAssetLoaderOptions {
  resolveUrl?: (assetId: string) => string | URL | Promise<string | URL>;
  dracoDecoderPath?: string;
  defaultMaterial?: THREE.Material;
  /** Automatically center model at origin on ground grid (y = 0) and scale to standard dimensions if needed. */
  normalize?: boolean;
  targetSize?: number;
}

/**
 * Universal 3D Asset Loader supporting GLB, GLTF (with Draco & Meshopt compression),
 * OBJ and STL formats, from remote URLs, blob objects, or local uploads.
 *
 * @deprecated Use `createResolverAssetLoader` instead — one actively supported
 * pipeline driven by a host `AssetResolver` (`.glb`/`.gltf`/`.obj`/`.stl`,
 * Draco/KTX2/Meshopt, `AbortSignal`, progress, `ResolvedAssetHandle` leases).
 * Options are not a drop-in superset: this loader defaults `normalize: true`
 * (resolver: `false`) and always computes `metadata` (resolver:
 * `inspectMetadata: true`); the resolver path has no `defaultMaterial` option.
 */
export function createUniversalAssetLoader(options: UniversalAssetLoaderOptions = {}) {
  const {
    resolveUrl = (id) => id,
    dracoDecoderPath = "https://www.gstatic.com/draco/versioned/decoders/1.5.7/",
    defaultMaterial,
    normalize = true,
    targetSize = 2.5,
  } = options;

  let gltfLoaderPromise: Promise<unknown> | null = null;

  async function getGltfLoader() {
    if (!gltfLoaderPromise) {
      gltfLoaderPromise = Promise.all([
        import("three/examples/jsm/loaders/GLTFLoader.js"),
        import("three/examples/jsm/loaders/DRACOLoader.js").catch(() => null),
        import("three/examples/jsm/libs/meshopt_decoder.module.js").catch(() => null),
      ])
        .then(async ([gltfMod, dracoMod, meshoptMod]) => {
          const loader = new gltfMod.GLTFLoader();

          // Meshopt compression support
          if (meshoptMod && "MeshoptDecoder" in meshoptMod) {
            try {
              const decoder = (meshoptMod as { MeshoptDecoder: { ready?: Promise<void> } })
                .MeshoptDecoder;
              if (decoder?.ready) {
                await decoder.ready;
              }
              loader.setMeshoptDecoder(decoder as Parameters<typeof loader.setMeshoptDecoder>[0]);
            } catch {
              // continue if meshopt fails
            }
          }

          // Draco compression support
          if (dracoMod && dracoDecoderPath) {
            try {
              const draco = new dracoMod.DRACOLoader();
              draco.setDecoderPath(dracoDecoderPath);
              loader.setDRACOLoader(draco);
            } catch {
              // optional
            }
          }
          return loader;
        })
        .catch((err) => {
          gltfLoaderPromise = null;
          throw err;
        });
    }
    return gltfLoaderPromise as Promise<{
      loadAsync(url: string): Promise<{ scene: THREE.Object3D; animations?: THREE.AnimationClip[] }>;
    }>;
  }

  return async function loadUniversalAsset(assetId: string): Promise<LoadedAsset> {
    let url: string;
    try {
      const resolved = await resolveUrl(assetId);
      url = typeof resolved === "string" ? resolved : resolved.href;
    } catch (cause) {
      throw new AssetError(AssetErrorCode.ResolveFailed, `Failed to resolve asset: ${assetId}`, {
        cause,
        detail: { assetId },
      });
    }

    const format = detectFormatFromUrl(url, assetId);
    const THREE = await import("three");
    let rootObject: THREE.Object3D;
    let animations: THREE.AnimationClip[] | undefined;
    /** Kept for KHR_materials_variants: three parses geometry, we read the JSON. */
    let gltfResult: unknown = null;

    try {
      if (format === "glb" || format === "gltf") {
        const loader = await getGltfLoader();
        const gltf = await loader.loadAsync(url);
        rootObject = gltf.scene;
        animations = gltf.animations;
        gltfResult = gltf;
      } else if (format === "obj") {
        const { OBJLoader } = await import("three/examples/jsm/loaders/OBJLoader.js");
        const loader = new OBJLoader();
        rootObject = await loader.loadAsync(url);
      } else if (format === "stl") {
        const { STLLoader } = await import("three/examples/jsm/loaders/STLLoader.js");
        const loader = new STLLoader();
        const geometry = await loader.loadAsync(url);
        const mat =
          defaultMaterial ??
          new THREE.MeshStandardMaterial({
            color: 0x4f8ef7,
            roughness: 0.35,
            metalness: 0.4,
          });
        rootObject = new THREE.Mesh(geometry, mat);
      } else {
        throw new Error(`Unsupported 3D format: ${format}`);
      }
    } catch (cause) {
      throw new AssetError(AssetErrorCode.LoadFailed, `Failed to load 3D model: ${assetId}`, {
        cause,
        detail: { assetId, url, format },
      });
    }

    // Auto-normalize bounding box and ground alignment if requested
    if (normalize) {
      rootObject = await normalizeAssetRoot(rootObject, targetSize);
    }

    // Inspect and attach metadata
    const metadata = inspectModel(rootObject);

    const asset: LoadedAsset = {
      scene: rootObject,
      metadata,
      dispose: () => {
        if (format === "stl" && defaultMaterial) {
          // Host owns `defaultMaterial`: detach before disposing the STL mesh so
          // sibling STL assets sharing the same material are not corrupted.
          rootObject.traverse((node) => {
            if (node instanceof THREE.Mesh && node.material === defaultMaterial) {
              node.material = [];
            }
          });
        }
        disposeAssetScene(rootObject, asset.variants);
      },
    };
    if (animations && animations.length > 0) {
      asset.animations = animations;
    }
    // Same parity as the resolver loader: this path also has to report
    // KHR_materials_variants, or `<scene-editor src>` and a host-loaded GLB would
    // disagree about what the asset declares.
    const variants = await collectMaterialVariants(gltfResult);
    if (variants) asset.variants = variants;
    return asset;
  };
}
