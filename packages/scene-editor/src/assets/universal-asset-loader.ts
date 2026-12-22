import type * as THREE from "three";
import { AssetError, AssetErrorCode } from "./asset-error";
import { disposeAssetScene } from "./asset-dispose";
import {
  UNIVERSAL_SUPPORTED_FORMATS,
  detectFormatFromUrl,
  type Supported3DFormat,
} from "./format";
import { collectMaterialVariants } from "./material-variants";
import type { LoadedAsset } from "./asset-cache";

export { UNIVERSAL_SUPPORTED_FORMATS, detectFormatFromUrl, type Supported3DFormat };

export interface ModelMetadata {
  vertexCount: number;
  triangleCount: number;
  meshCount: number;
  boundingBox: {
    min: [number, number, number];
    max: [number, number, number];
    size: [number, number, number];
  };
}

export function inspectModel(object: THREE.Object3D): ModelMetadata {
  let vertexCount = 0;
  let triangleCount = 0;
  let meshCount = 0;

  object.updateMatrixWorld?.(true);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  object.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      meshCount++;
      const mesh = child as THREE.Mesh;
      const geom = mesh.geometry;
      if (geom) {
        if (geom.index) {
          triangleCount += geom.index.count / 3;
        } else if (geom.attributes.position) {
          triangleCount += geom.attributes.position.count / 3;
        }
        if (geom.attributes.position) {
          vertexCount += geom.attributes.position.count;
        }
        if (!geom.boundingBox) geom.computeBoundingBox();
        const bb = geom.boundingBox;
        const m = mesh.matrixWorld?.elements;
        if (bb && m && m.length === 16) {
          const xs = [bb.min.x, bb.max.x];
          const ys = [bb.min.y, bb.max.y];
          const zs = [bb.min.z, bb.max.z];
          for (const x of xs) {
            for (const y of ys) {
              for (const z of zs) {
                const wx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
                const wy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
                const wz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
                if (wx < minX) minX = wx;
                if (wy < minY) minY = wy;
                if (wz < minZ) minZ = wz;
                if (wx > maxX) maxX = wx;
                if (wy > maxY) maxY = wy;
                if (wz > maxZ) maxZ = wz;
              }
            }
          }
        }
      }
    }
  });

  const hasBounds = Number.isFinite(minX);
  const bMin: [number, number, number] = hasBounds ? [minX, minY, minZ] : [Infinity, Infinity, Infinity];
  const bMax: [number, number, number] = hasBounds ? [maxX, maxY, maxZ] : [-Infinity, -Infinity, -Infinity];
  const size: [number, number, number] = hasBounds
    ? [maxX - minX, maxY - minY, maxZ - minZ]
    : [0, 0, 0];

  return {
    vertexCount,
    triangleCount: Math.round(triangleCount),
    meshCount,
    boundingBox: {
      min: bMin,
      max: bMax,
      size,
    },
  };
}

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
      const rawBox = new THREE.Box3().setFromObject(rootObject);
      if (!rawBox.isEmpty()) {
        const rawSize = rawBox.getSize(new THREE.Vector3());
        const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z);

        // If model dimensions are outside standard range (e.g. raw CAD or millimeter scale > 10 units)
        if (maxDim > 10 || (maxDim > 0 && maxDim < 0.2)) {
          const scale = targetSize / maxDim;
          rootObject.scale.multiplyScalar(scale);
        }
        rootObject.updateMatrixWorld(true);

        // Re-center on X/Z and rest on ground Y = 0
        const alignedBox = new THREE.Box3().setFromObject(rootObject);
        rootObject.position.x -= (alignedBox.min.x + alignedBox.max.x) / 2;
        rootObject.position.y -= alignedBox.min.y;
        rootObject.position.z -= (alignedBox.min.z + alignedBox.max.z) / 2;
        rootObject.updateMatrixWorld(true);
      }

      // The mount step overwrites the root transform with the document values
      // (`applyDtoTransform`), so the normalization has to live one level down
      // behind an identity wrapper — otherwise a 154-unit model snaps back to
      // its raw scale and the camera frames it from 200 units away.
      const normalized = new THREE.Group();
      normalized.name = rootObject.name;
      normalized.add(rootObject);
      rootObject = normalized;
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
