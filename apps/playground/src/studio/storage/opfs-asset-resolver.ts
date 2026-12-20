import {
  assetFormatHint,
  type AssetResolveContext,
  type AssetResolver,
  type ResolvedAssetHandle,
} from "@scenio/scene-editor";
import type { AssetStorageCoordinator } from "./quota-lru";

export interface OpfsAssetResolverOptions {
  /** Maps logical `assetId` to its remote source URL (e.g. CDN / API endpoint). */
  readonly resolveRemoteUrl: (assetId: string) => Promise<string | URL> | string | URL;
  readonly storage: AssetStorageCoordinator;
  /**
   * Decide whether a remote URL should be cached in OPFS.
   * Defaults to self-contained `.glb` binaries over http(s) / relative paths
   * (multi-file `.gltf` has external relative buffers/textures unless persisted as a bundle).
   */
  readonly shouldCache?: (url: string, assetId: string) => boolean;
  /** Injectable URL object creator/revoker for Node unit tests. */
  readonly createObjectUrl?: (blob: Blob) => string;
  readonly revokeObjectUrl?: (url: string) => void;
}

function defaultShouldCache(url: string, assetId: string): boolean {
  if (url.startsWith("blob:") || url.startsWith("data:")) return false;
  const ext = assetFormatHint(url, assetId);
  return ext === "glb";
}

/**
 * SDK `AssetResolver` adapter backed by {@link AssetStorageCoordinator} (Phase 3 / A6).
 *
 * Returns a Phase 0 {@link ResolvedAssetHandle} carrying:
 * - `url`: disk-backed OPFS `Blob URL` (zero JS heap copy)
 * - `formatHint`: explicit extension so `blob:` URLs never fail format detection
 * - `release()`: revokes the `Blob URL` and releases the Web Lock shared read lease
 *   automatically when `AssetCache.release()` reaches refCount 0 or on load error/abort.
 *
 * Gracefully degrades to the direct remote URL on `QuotaExceededError` or OPFS
 * unavailability — never breaks model loading.
 */
export function createOpfsAssetResolver(options: OpfsAssetResolverOptions): AssetResolver {
  const shouldCache = options.shouldCache ?? defaultShouldCache;
  const createObjectUrl = options.createObjectUrl ?? ((blob: Blob) => URL.createObjectURL(blob));
  const revokeObjectUrl = options.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url));

  return {
    async resolve(
      assetId: string,
      context?: AssetResolveContext,
    ): Promise<string | URL | ResolvedAssetHandle> {
      const raw = await options.resolveRemoteUrl(assetId);
      const remoteUrl = typeof raw === "string" ? raw : raw.href;

      if (options.storage.tier === "passthrough" || !shouldCache(remoteUrl, assetId)) {
        return remoteUrl;
      }

      const formatHint = assetFormatHint(remoteUrl, assetId) ?? undefined;
      try {
        const acquired = await options.storage.acquireAsset(assetId, remoteUrl, {
          ...(formatHint ? { formatHint } : {}),
          ...(context?.signal ? { signal: context.signal } : {}),
          ...(context?.onProgress ? { onProgress: context.onProgress } : {}),
        });

        let blobUrl: string;
        try {
          blobUrl = createObjectUrl(acquired.blob);
        } catch (err) {
          acquired.release();
          throw err;
        }

        let released = false;
        const release = (): void => {
          if (released) return;
          released = true;
          try {
            revokeObjectUrl(blobUrl);
          } finally {
            acquired.release();
          }
        };

        return {
          url: blobUrl,
          ...(acquired.formatHint ? { formatHint: acquired.formatHint } : {}),
          release,
        };
      } catch (err) {
        // Propagate intentional aborts rather than masking cancellation with a fallback fetch.
        if (context?.signal?.aborted) throw err;
        // Quota exhaustion, private browsing OPFS block, or worker failure: degrade transparently.
        options.storage.reportDegraded(
          `OPFS cache unavailable for "${assetId}"; falling back to direct remote URL`,
          err,
        );
        return remoteUrl;
      }
    },
  };
}
