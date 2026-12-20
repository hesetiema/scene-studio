import { AssetError, AssetErrorCode } from "./asset-error";
import type { MaterialVariantSet } from "./material-variants";

export interface LoadedAsset {
  /** Opaque runtime-specific handle (e.g. THREE.Group). */
  scene: unknown;
  /** Optional dispose hook owned by the loader. */
  dispose?: () => void;
  /** Optional metadata about the asset (e.g. bounding box, polycount). */
  metadata?: unknown;
  /** Optional glTF animation clips (THREE.AnimationClip[]) forwarded to the runtime. */
  animations?: readonly unknown[];
  /**
   * Optional `KHR_materials_variants` set. Absent when the asset declares none,
   * or when the host's loader cannot parse it.
   */
  variants?: MaterialVariantSet;
}

/** Byte-level progress for one asset load (`total` may be 0 when unknown). */
export interface AssetLoadProgress {
  loaded: number;
  total: number;
}

/** Optional per-load context handed to the loader (progress reporting and cancellation). */
export interface AssetLoadContext {
  readonly onProgress?: (progress: AssetLoadProgress) => void;
  readonly signal?: AbortSignal;
}

export type AssetLoader = (
  assetId: string,
  context?: AssetLoadContext,
) => Promise<LoadedAsset>;

interface CacheEntry {
  asset: LoadedAsset | undefined;
  refCount: number;
  pending?: Promise<LoadedAsset> | undefined;
  disposed?: boolean;
}

/**
 * assetId-level shared cache with refcounting (D11/D12).
 * - retain/release owns the lifecycle; dispose is called when refCount hits 0
 * - parallel retains of the same id collapse to one load
 * - eviction at refCount 0 → next retain reloads
 */
export class AssetCache {
  readonly #entries = new Map<string, CacheEntry>();
  readonly #loader: AssetLoader;

  constructor(loader: AssetLoader) {
    this.#loader = loader;
  }

  has(assetId: string): boolean {
    return this.#entries.has(assetId);
  }

  /** Current refcount (0 = not held). */
  refCount(assetId: string): number {
    return this.#entries.get(assetId)?.refCount ?? 0;
  }

  async get(assetId: string): Promise<LoadedAsset> {
    const entry = this.#entries.get(assetId);
    if (entry?.asset) return entry.asset;
    if (entry?.pending) return entry.pending;
    throw new AssetError(AssetErrorCode.NotFound, `Asset not loaded: ${assetId}`, {
      detail: { assetId },
    });
  }

  /**
   * Acquire a reference. Only the call that actually starts the load receives
   * `context` progress; later concurrent retains join the same promise.
   */
  async retain(assetId: string, context?: AssetLoadContext): Promise<LoadedAsset> {
    let entry = this.#entries.get(assetId);
    if (entry?.asset) {
      entry.refCount += 1;
      return entry.asset;
    }
    if (entry?.pending) {
      entry.refCount += 1;
      return entry.pending;
    }
    const created: CacheEntry = { asset: undefined, refCount: 1 };
    this.#entries.set(assetId, created);
    const pending = this.#loader(assetId, context).then(
      (asset) => {
        created.pending = undefined;
        if (created.disposed || this.#entries.get(assetId) !== created) {
          try {
            asset.dispose?.();
          } catch {
            // dispose is best-effort
          }
          return asset;
        }
        created.asset = asset;
        return asset;
      },
      (cause) => {
        if (this.#entries.get(assetId) === created) {
          this.#entries.delete(assetId);
        }
        // Loaders already classify their failures (resolve vs load vs format);
        // keep those codes so hosts can switch on the documented AssetErrorCode.
        if (cause instanceof AssetError) throw cause;
        throw new AssetError(AssetErrorCode.LoadFailed, `Failed to load asset: ${assetId}`, {
          cause,
          detail: { assetId },
        });
      },
    );
    created.pending = pending;
    return pending;
  }

  release(assetId: string): void {
    const entry = this.#entries.get(assetId);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      entry.disposed = true;
      this.#entries.delete(assetId);
      try {
        entry.asset?.dispose?.();
      } catch {
        // dispose is best-effort (D12: loader owns GPU cleanup on last release)
      }
    }
  }

  clear(): void {
    for (const [id, entry] of this.#entries) {
      entry.disposed = true;
      try {
        entry.asset?.dispose?.();
      } catch {
        // ignore
      }
      this.#entries.delete(id);
    }
  }
}
