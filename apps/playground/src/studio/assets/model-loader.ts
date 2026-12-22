import {
  AssetCache,
  createDocumentFromAsset,
  createFileBundleUrl,
  createResolverAssetLoader,
  inspectModel,
  type AssetResolver,
  type FileBundle,
  type MinimalGltfLoader,
  type SceneDocument,
  type Supported3DFormat,
} from "@scenio/scene-editor";
import * as THREE from "three";
import { createSingleModelDoc, showcaseDoc } from "../bootstrap";
import {
  createOpfsAssetResolver,
  type AssetStorageCoordinator,
} from "../storage";

type AssetFactoryResult =
  | THREE.Object3D
  | { object: THREE.Object3D; animations?: THREE.AnimationClip[] };

type AssetFactory = () => AssetFactoryResult;

const DRACO_DECODER_PATH = "https://www.gstatic.com/draco/versioned/decoders/1.5.7/";

/**
 * Lazy GLTFLoader for the studio: code-split on first use, with Draco + Meshopt
 * wired the way the deprecated universal loader used to configure it.
 */
function createPlaygroundGltfLoader(): MinimalGltfLoader {
  type Loader = import("three/examples/jsm/loaders/GLTFLoader.js").GLTFLoader;
  let pending: Promise<Loader> | null = null;
  const load = (): Promise<Loader> =>
    (pending ??= Promise.all([
      import("three/examples/jsm/loaders/GLTFLoader.js"),
      import("three/examples/jsm/loaders/DRACOLoader.js").catch(() => null),
      import("three/examples/jsm/libs/meshopt_decoder.module.js").catch(() => null),
    ])
      .then(async ([gltfMod, dracoMod, meshoptMod]) => {
        const loader = new gltfMod.GLTFLoader();
        if (meshoptMod && "MeshoptDecoder" in meshoptMod) {
          try {
            const decoder = (meshoptMod as { MeshoptDecoder: { ready?: Promise<void> } })
              .MeshoptDecoder;
            if (decoder?.ready) await decoder.ready;
            loader.setMeshoptDecoder(decoder as Parameters<typeof loader.setMeshoptDecoder>[0]);
          } catch {
            // Meshopt stays optional, same as the old loader
          }
        }
        if (dracoMod) {
          try {
            const draco = new dracoMod.DRACOLoader();
            draco.setDecoderPath(DRACO_DECODER_PATH);
            loader.setDRACOLoader(draco);
          } catch {
            // Draco stays optional
          }
        }
        return loader;
      })
      .catch((err) => {
        pending = null;
        throw err;
      }));
  return {
    loadAsync: async (url) => (await load()).loadAsync(url),
    load: (url, onLoad, onProgress, onError) => {
      void load().then(
        (loader) => loader.load(url, onLoad, onProgress, onError),
        (err) => onError?.(err),
      );
    },
  };
}

/** Studio framing for a freshly opened model: 3/4 view, grid on, dark backdrop. */
const STUDIO_VIEW = {
  camera: { position: [4.4, 2.8, 5.2] as [number, number, number], target: [0, 1.25, 0] as [number, number, number], fov: 48 },
  environment: { background: "#0c0e12", gridVisible: true },
};

/**
 * ModelLoader: owns the asset registry, lazy GLTF loading and the shared
 * `AssetCache` used by the stdio runtime.
 *
 * Built-in samples are the Khronos glTF sample assets served by
 * `KhronosGroup/GLTF-Sample-Viewer` (the models themselves live in
 * `KhronosGroup/glTF-Sample-Assets`), copied into `public/assets/`.
 *
 * Three of them exist for capability demos rather than looks: `MaterialsVariantsShoe`
 * (KHR_materials_variants), `MorphPrimitivesTest` (morph targets, deliberately
 * static so the weight slider is usable) and `Cameras`
 * (two cameras authored in the asset). Without an asset that declares these, the
 * corresponding switches would have nothing to act on.
 */
/**
 * 样本资产在 `public/assets/`。Pages 构建部署在子路径下（`/scene-studio/`），
 * 而 vite 只改写 HTML 与构建期引用，模块里的字符串它不管 —— 所以这里必须走
 * `BASE_URL`。dev 下它就是 `/`，行为与写死绝对路径一致。
 */
const asset = (file: string) => `${import.meta.env.BASE_URL}assets/${file}`;

export class ModelLoader {
  /** Universal asset registry for built-in and dynamically registered models */
  private readonly registry = new Map<string, string | AssetFactory>([
    ["damaged-helmet", asset("DamagedHelmet.glb")],
    ["boom-box", asset("BoomBox.glb")],
    ["fox", asset("Fox.glb")],
    ["water-bottle", asset("WaterBottle.glb")],
    ["milk-truck", asset("CesiumMilkTruck.glb")],
    // 三个「资产自带能力」的样本：没有它们，变体 / 形变 / 多相机的开关没有东西可演。
    ["variants-shoe", asset("MaterialsVariantsShoe.glb")],
    ["morph-targets", asset("MorphPrimitivesTest.glb")],
    ["cameras", asset("Cameras.gltf")],
    [
      "gem",
      () =>
        new THREE.Mesh(
          new THREE.IcosahedronGeometry(0.7),
          new THREE.MeshStandardMaterial({
            color: 0x38e2ff,
            metalness: 0.3,
            roughness: 0.15,
            flatShading: true,
          }),
        ),
    ],
  ]);

  private readonly resolvedAssetLoader;
  private readonly demoAssetLoader;
  private readonly assetCache: AssetCache;
  private readonly opfsResolver: AssetResolver | null;
  /** Blob URLs of the last upload; revoked when the next one replaces them. */
  private bundle: FileBundle | null = null;
  private uploadSeq = 0;

  constructor(options: { storage?: AssetStorageCoordinator } = {}) {
    this.opfsResolver = options.storage
      ? createOpfsAssetResolver({
          storage: options.storage,
          resolveRemoteUrl: (assetId) => {
            const entry = this.registry.get(assetId);
            return typeof entry === "string" ? entry : assetId;
          },
        })
      : null;

    this.resolvedAssetLoader = createResolverAssetLoader({
      resolver: {
        resolve: async (assetId) => {
          // OPFS/CAS returns a lease-backed handle; returning it verbatim lets
          // the resolver loader release the Blob URL / read lease on dispose or failure.
          if (this.opfsResolver) return this.opfsResolver.resolve(assetId);
          const entry = this.registry.get(assetId);
          return typeof entry === "string" ? entry : assetId;
        },
      },
      gltfLoader: createPlaygroundGltfLoader(),
      normalize: true,
      targetSize: 2.5,
      inspectMetadata: true,
    });

    this.demoAssetLoader = async (assetId: string) => {
      const customFactory = this.registry.get(assetId);
      if (typeof customFactory === "function") {
        const built = customFactory();
        const root = new THREE.Group();
        if (built instanceof THREE.Object3D) {
          root.add(built);
          return { scene: root, metadata: inspectModel(root) };
        }
        root.add(built.object);
        return {
          scene: root,
          metadata: inspectModel(root),
          ...(built.animations?.length ? { animations: built.animations } : {}),
        };
      }

      // GLB / glTF / OBJ / STL: the unified resolver loader resolves (via OPFS
      // CAS when available), normalizes, inspects metadata and forwards clips.
      return this.resolvedAssetLoader(assetId);
    };

    this.assetCache = new AssetCache(this.demoAssetLoader);
  }

  /** Shared AssetCache instance for the ThreeRuntime. */
  getAssetCache(): AssetCache {
    return this.assetCache;
  }

  /** Register a custom asset URL or procedural factory. */
  registerAsset(assetId: string, urlOrFactory: string | (() => THREE.Object3D)): void {
    this.registry.set(assetId, urlOrFactory);
  }

  /**
   * Create a SceneDocument for a custom uploaded / remote 3D model.
   * Registers the asset URL and returns the doc + display metadata.
   * Caller is responsible for el.loadDocument(), host/UI updates, and camera framing.
   */
  async createCustomModelDoc(
    urlOrFile: string | File,
    customName?: string,
  ): Promise<{ doc: SceneDocument; filename: string; format: Supported3DFormat }> {
    if (typeof urlOrFile === "string") {
      const filename = customName || urlOrFile.split("/").pop()?.split("?")[0] || "Custom Model";
      return this.#createDoc(urlOrFile, filename);
    }
    const loaded = await this.createFilesModelDoc([urlOrFile]);
    if (customName) {
      // The label is the user's, the file name is the asset's.
      const object = loaded.doc.objects[0];
      if (object) object.name = customName;
    }
    return loaded;
  }

  /**
   * Create a document from a dropped/picked bundle. A `.gltf` arrives with its
   * `.bin` and textures; `createFileBundleUrl()` rewrites those relative URIs to
   * Blob URLs and hands back the asset id (which keeps the format extension).
   */
  async createFilesModelDoc(
    files: File[],
  ): Promise<{ doc: SceneDocument; filename: string; format: Supported3DFormat }> {
    const bundle = await createFileBundleUrl(files, {
      assetIdPrefix: `upload-${++this.uploadSeq}`,
    });
    this.bundle?.dispose();
    this.bundle = bundle;
    this.registry.set(bundle.assetId, bundle.url);

    return {
      doc: this.#documentFor(bundle.assetId, bundle.name),
      filename: bundle.files[0]?.name ?? bundle.name,
      format: bundle.format,
    };
  }

  /**
   * Create a SceneDocument for a predefined model option (dropdown value).
   * Returns null if the option is unknown.
   */
  createModelDocByOption(
    value: string,
  ): { doc: SceneDocument; telemetryName: string; telemetryFormat: string } | null {
    if (value === "damaged-helmet") {
      return {
        doc: structuredClone(showcaseDoc),
        telemetryName: "Damaged Helmet",
        telemetryFormat: "glTF / GLB（Khronos 示例）",
      };
    }
    if (value === "boom-box") {
      const doc = createSingleModelDoc("boom-box", "Boom Box");
      return { doc, telemetryName: "Boom Box", telemetryFormat: "glTF / GLB（自发光材质）" };
    }
    if (value === "fox") {
      const doc = createSingleModelDoc("fox", "Fox");
      return {
        doc,
        telemetryName: "Fox（含动画）",
        telemetryFormat: "glTF / GLB + 骨骼动画",
      };
    }
    if (value === "water-bottle") {
      const doc = createSingleModelDoc("water-bottle", "Water Bottle");
      return { doc, telemetryName: "Water Bottle", telemetryFormat: "glTF / GLB（PBR 玻璃瓶）" };
    }
    if (value === "milk-truck") {
      const doc = createSingleModelDoc("milk-truck", "Cesium Milk Truck");
      return {
        doc,
        telemetryName: "Cesium Milk Truck（含动画）",
        telemetryFormat: "glTF / GLB（多部件 + 动画）",
      };
    }
    if (value === "variants-shoe") {
      const doc = createSingleModelDoc("variants-shoe", "Materials Variants Shoe");
      return {
        doc,
        telemetryName: "Materials Variants Shoe",
        telemetryFormat: "glTF / GLB + KHR_materials_variants",
      };
    }
    if (value === "morph-targets") {
      const doc = createSingleModelDoc("morph-targets", "Morph Primitives");
      return {
        doc,
        telemetryName: "Morph Primitives（形变目标）",
        telemetryFormat: "glTF / GLB（静态形变，无动画）",
      };
    }
    if (value === "cameras") {
      const doc = createSingleModelDoc("cameras", "Cameras");
      return {
        doc,
        telemetryName: "Cameras（资产内置相机）",
        telemetryFormat: "glTF（.gltf + .bin）",
      };
    }
    return null;
  }

  #createDoc(
    url: string,
    filename: string,
  ): { doc: SceneDocument; filename: string; format: Supported3DFormat } {
    const assetId = `custom-${++this.uploadSeq}`;
    this.registry.set(assetId, url);
    return {
      doc: this.#documentFor(assetId, filename.replace(/\.[^/.]+$/, "")),
      filename,
      format: formatOf(filename),
    };
  }

  #documentFor(assetId: string, name: string): SceneDocument {
    return createDocumentFromAsset({ assetId, name, view: STUDIO_VIEW });
  }
}

const SUPPORTED_FILE_EXTENSIONS: readonly Supported3DFormat[] = ["gltf", "glb", "obj", "stl"];

function formatOf(name: string): Supported3DFormat {
  const ext = name.split("?")[0]?.split(".").pop()?.toLowerCase();
  return SUPPORTED_FILE_EXTENSIONS.find((format) => format === ext) ?? "glb";
}
