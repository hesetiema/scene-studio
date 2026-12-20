import type {
  AssetIndexEntry,
  BinaryCasStore,
  BundleManifestEntry,
  DocumentDraftEntry,
  LockManagerPort,
  MetadataStore,
  QuotaEstimatorPort,
  StorageDegradationEvent,
  StorageProgress,
  StorageTier,
} from "./storage-port";

export interface StorageCoordinatorOptions {
  readonly meta: MetadataStore;
  readonly cas: BinaryCasStore;
  readonly locks: LockManagerPort;
  readonly quota: QuotaEstimatorPort;
  /** Soft upper cap in bytes (default: 4 GiB or browser quota * highWaterRatio). */
  readonly maxBytes?: number;
  /** Ratio of budget that triggers LRU eviction (default 0.80). */
  readonly highWaterRatio?: number;
  /** Target ratio to evict down to (default 0.65). */
  readonly lowWaterRatio?: number;
  /** Clock seam for deterministic LRU tests. */
  readonly now?: () => number;
  /** Reported when storage degrades (quota exhaustion, OPFS error). */
  readonly onDegraded?: (event: StorageDegradationEvent) => void;
}

export interface AcquiredAsset {
  readonly blob: Blob;
  readonly contentHash: string;
  readonly size: number;
  readonly formatHint?: string;
  readonly fromCache: boolean;
  /** Idempotent release of the shared Web Lock read lease. */
  release(): void;
}

export interface StorageStats {
  readonly tier: StorageTier;
  readonly cachedAssets: number;
  readonly cachedBytes: number;
  readonly pinnedAssets: number;
  readonly browserUsage: number;
  readonly browserQuota: number;
}

export interface SweepReport {
  readonly removedTemps: number;
  readonly removedOrphanCas: number;
  readonly removedDanglingMeta: number;
}

export interface EvictionReport {
  readonly evictedCount: number;
  readonly freedBytes: number;
  readonly skippedActiveLeases: number;
}

const DEFAULT_MAX_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB
const DEFAULT_HIGH_WATER = 0.8;
const DEFAULT_LOW_WATER = 0.65;

const writeLockName = (key: string) => `opfs:write:${key}`;
const leaseLockName = (hash: string) => `opfs:lease:${hash}`;
const GC_LOCK_NAME = "opfs:gc";

/**
 * Storage Coordinator (Phase 3 / A6):
 * Orchestrates Control Plane (IndexedDB) + Data Plane (OPFS CAS) + Web Locks:
 *
 * - Multi-tab safe writes (exclusive write lock prevents duplicate downloads)
 * - Lease-safe LRU eviction (`ifAvailable: true` skips any asset rendered in any tab)
 * - Boot GC sweep (cleans orphan `/tmp/*.part`, orphan CAS files, dangling metadata)
 * - Zero-copy disk reads (`Blob` handle + `readRange` for chunked BIM/point clouds)
 */
export class AssetStorageCoordinator {
  readonly #meta: MetadataStore;
  readonly #cas: BinaryCasStore;
  readonly #locks: LockManagerPort;
  readonly #quota: QuotaEstimatorPort;
  readonly #maxBytes: number;
  readonly #highWater: number;
  readonly #lowWater: number;
  readonly #now: () => number;
  readonly #onDegraded: ((event: StorageDegradationEvent) => void) | undefined;

  readonly #activeTxIds = new Set<string>();
  #txSeq = 0;
  #persistenceRequested = false;

  constructor(options: StorageCoordinatorOptions) {
    this.#meta = options.meta;
    this.#cas = options.cas;
    this.#locks = options.locks;
    this.#quota = options.quota;
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.#highWater = options.highWaterRatio ?? DEFAULT_HIGH_WATER;
    this.#lowWater = options.lowWaterRatio ?? DEFAULT_LOW_WATER;
    this.#now = options.now ?? (() => Date.now());
    this.#onDegraded = options.onDegraded;
  }

  get tier(): StorageTier {
    return this.#cas.tier;
  }

  /**
   * Resolve an asset from OPFS CAS if present, or stream-download and commit it
   * via 2PC under an exclusive write lock, returning a lease-backed zero-copy Blob.
   */
  async acquireAsset(
    assetId: string,
    sourceUrl: string,
    options: {
      formatHint?: string;
      expectedHash?: string;
      pinned?: boolean;
      signal?: AbortSignal;
      onProgress?: (progress: StorageProgress) => void;
    } = {},
  ): Promise<AcquiredAsset> {
    // 1. Fast path: already cached in CAS.
    const hit = await this.#tryOpenCached(assetId, sourceUrl);
    if (hit) return hit;

    if (!this.#persistenceRequested) {
      this.#persistenceRequested = true;
      void this.#quota.requestPersistence?.();
    }

    // 2. Cold path: serialize downloads of the same asset across tabs.
    const committedHash = await this.#locks.requestExclusive(
      writeLockName(assetId),
      async () => {
        // Double-check inside the lock: another tab may have just finished writing it.
        const existing = await this.#meta.getAssetById(assetId);
        if (
          existing &&
          existing.state === "ready" &&
          existing.sourceUrl === sourceUrl &&
          (await this.#cas.has(existing.contentHash))
        ) {
          return {
            hash: existing.contentHash,
            size: existing.size,
            formatHint: existing.formatHint ?? options.formatHint,
            fromCache: true,
          };
        }

        await this.ensureQuota();

        const txId = `${this.#now()}-${++this.#txSeq}`;
        this.#activeTxIds.add(txId);
        try {
          const result = await this.#cas.fetchAndCommit({
            txId,
            sourceUrl,
            ...(options.expectedHash ? { expectedHash: options.expectedHash } : {}),
            ...(options.signal ? { signal: options.signal } : {}),
            ...(options.onProgress ? { onProgress: options.onProgress } : {}),
          });

          const entry: AssetIndexEntry = {
            contentHash: result.contentHash,
            assetId,
            sourceUrl,
            size: result.size,
            ...(options.formatHint ? { formatHint: options.formatHint } : {}),
            ...(result.etag ? { etag: result.etag } : {}),
            state: "ready",
            lastAccessAt: this.#now(),
            pinned: options.pinned ?? false,
          };
          await this.#meta.putAsset(entry);

          return {
            hash: result.contentHash,
            size: result.size,
            formatHint: entry.formatHint,
            fromCache: false,
          };
        } finally {
          this.#activeTxIds.delete(txId);
        }
      },
    );

    if (!committedHash) {
      throw new Error(`Failed to acquire write lock for asset: ${assetId}`);
    }

    return this.#openWithLease(
      committedHash.hash,
      committedHash.size,
      committedHash.formatHint,
      committedHash.fromCache,
    );
  }

  /** Store a local user-dropped multi-file bundle (`.gltf` + sidecars) into CAS + IDB manifest. */
  async persistBundle(
    assetId: string,
    primaryPath: string,
    format: string,
    files: ReadonlyMap<string, Blob>,
  ): Promise<BundleManifestEntry> {
    await this.ensureQuota();
    const mapping: Record<string, string> = {};
    let primaryHash = "";

    for (const [relativePath, blob] of files) {
      const txId = `bundle-${this.#now()}-${++this.#txSeq}`;
      this.#activeTxIds.add(txId);
      try {
        const stored = await this.#cas.putBlob(blob, txId);
        mapping[relativePath] = stored.contentHash;
        if (relativePath === primaryPath) primaryHash = stored.contentHash;
        await this.#meta.putAsset({
          contentHash: stored.contentHash,
          assetId: `${assetId}:${relativePath}`,
          sourceUrl: `bundle://${assetId}/${relativePath}`,
          size: stored.size,
          state: "ready",
          lastAccessAt: this.#now(),
          pinned: false,
        });
      } finally {
        this.#activeTxIds.delete(txId);
      }
    }

    if (!primaryHash) {
      throw new Error(`Bundle primary file not found: ${primaryPath}`);
    }

    const manifest: BundleManifestEntry = {
      assetId,
      primaryHash,
      format,
      files: mapping,
      updatedAt: this.#now(),
    };
    await this.#meta.putBundle(manifest);
    return manifest;
  }

  /** Random-access range read for chunked large assets (BIM / Revit / point clouds). */
  async readRange(
    contentHash: string,
    offset: number,
    length: number,
  ): Promise<Uint8Array | null> {
    const release = await this.#locks.acquireSharedLease(leaseLockName(contentHash));
    try {
      await this.#meta.touchAsset(contentHash, this.#now());
      return await this.#cas.readRange(contentHash, offset, length);
    } finally {
      release();
    }
  }

  /** Pin or unpin an asset to protect it from automatic LRU eviction. */
  async setPinned(contentHash: string, pinned: boolean): Promise<void> {
    const existing = await this.#meta.getAssetByHash(contentHash);
    if (!existing) return;
    await this.#meta.putAsset({ ...existing, pinned });
  }

  /** Local hot-save document drafts (small JSON only). */
  saveDraft(draft: DocumentDraftEntry): Promise<void> {
    return this.#meta.putDraft(draft);
  }

  loadDraft(sceneId: string): Promise<DocumentDraftEntry | null> {
    return this.#meta.getDraft(sceneId);
  }

  clearDraft(sceneId: string): Promise<void> {
    return this.#meta.deleteDraft(sceneId);
  }

  /**
   * Startup crash-recovery sweep:
   * 1. Removes abandoned `/tmp/*.part` files not belonging to an active write;
   * 2. Removes orphan `/cas/` files absent from `ready` metadata;
   * 3. Removes dangling metadata entries whose CAS binary is missing.
   */
  async sweepOrphans(): Promise<SweepReport> {
    const result = await this.#locks.requestExclusive(GC_LOCK_NAME, async () => {
      let removedTemps = 0;
      let removedOrphanCas = 0;
      let removedDanglingMeta = 0;

      // 1. Clean abandoned temp files.
      for (const txId of await this.#cas.listTempIds()) {
        if (this.#activeTxIds.has(txId)) continue;
        await this.#cas.removeTemp(txId);
        removedTemps += 1;
      }

      const metaEntries = await this.#meta.listAssets();
      const casHashes = new Set(await this.#cas.listCasHashes());
      const readyHashes = new Set<string>();

      // 2. Clean dangling metadata whose CAS file disappeared.
      for (const entry of metaEntries) {
        if (entry.state !== "ready" || !casHashes.has(entry.contentHash)) {
          await this.#meta.deleteAsset(entry.contentHash);
          removedDanglingMeta += 1;
        } else {
          readyHashes.add(entry.contentHash);
        }
      }

      // 3. Clean orphan CAS files not referenced by any ready metadata entry.
      for (const hash of casHashes) {
        if (readyHashes.has(hash)) continue;
        const removed = await this.#locks.requestExclusive(
          leaseLockName(hash),
          async () => {
            await this.#cas.remove(hash);
            return true;
          },
          { ifAvailable: true },
        );
        if (removed) removedOrphanCas += 1;
      }

      return { removedTemps, removedOrphanCas, removedDanglingMeta };
    });

    return result ?? { removedTemps: 0, removedOrphanCas: 0, removedDanglingMeta: 0 };
  }

  /**
   * Enforce dual-watermark quota budget (highWater → lowWater) by evicting
   * unpinned, unleased CAS entries in ascending `lastAccessAt` order.
   * Always deletes IDB index BEFORE deleting OPFS file to avoid dangling hits.
   */
  async ensureQuota(incomingBytes = 0): Promise<EvictionReport> {
    const report = await this.#locks.requestExclusive(GC_LOCK_NAME, async () => {
      const est = await this.#quota.estimate();
      const assets = await this.#meta.listAssets();
      const cachedBytes = assets.reduce((sum, item) => sum + item.size, 0);

      const budget =
        est.quota > 0 ? Math.min(this.#maxBytes, est.quota) : this.#maxBytes;
      const effectiveUsage = Math.max(est.usage, cachedBytes) + incomingBytes;
      const highBytes = budget * this.#highWater;
      const lowBytes = budget * this.#lowWater;

      if (effectiveUsage <= highBytes) {
        return { evictedCount: 0, freedBytes: 0, skippedActiveLeases: 0 };
      }

      const candidates = assets
        .filter((item) => item.state === "ready" && !item.pinned)
        .sort((a, b) => a.lastAccessAt - b.lastAccessAt);

      let currentUsage = effectiveUsage;
      let evictedCount = 0;
      let freedBytes = 0;
      let skippedActiveLeases = 0;

      for (const entry of candidates) {
        if (currentUsage <= lowBytes) break;

        // Exclusive ifAvailable check on the read-lease lock guarantees we NEVER
        // delete a model currently rendered in this or any other tab.
        const evicted = await this.#locks.requestExclusive(
          leaseLockName(entry.contentHash),
          async () => {
            await this.#meta.deleteAsset(entry.contentHash);
            await this.#cas.remove(entry.contentHash);
            return true;
          },
          { ifAvailable: true },
        );

        if (!evicted) {
          skippedActiveLeases += 1;
          continue;
        }

        evictedCount += 1;
        freedBytes += entry.size;
        currentUsage -= entry.size;
      }

      return { evictedCount, freedBytes, skippedActiveLeases };
    });

    return report ?? { evictedCount: 0, freedBytes: 0, skippedActiveLeases: 0 };
  }

  async stats(): Promise<StorageStats> {
    const [assets, est] = await Promise.all([this.#meta.listAssets(), this.#quota.estimate()]);
    const ready = assets.filter((item) => item.state === "ready");
    return {
      tier: this.#cas.tier,
      cachedAssets: ready.length,
      cachedBytes: ready.reduce((sum, item) => sum + item.size, 0),
      pinnedAssets: ready.filter((item) => item.pinned).length,
      browserUsage: est.usage,
      browserQuota: est.quota,
    };
  }

  reportDegraded(reason: string, cause?: unknown): void {
    this.#onDegraded?.({
      tier: this.#cas.tier,
      reason,
      ...(cause !== undefined ? { cause } : {}),
    });
  }

  dispose(): void {
    this.#cas.dispose?.();
  }

  async #tryOpenCached(assetId: string, sourceUrl: string): Promise<AcquiredAsset | null> {
    const entry = await this.#meta.getAssetById(assetId);
    if (!entry || entry.state !== "ready" || entry.sourceUrl !== sourceUrl) {
      return null;
    }
    const releaseLease = await this.#locks.acquireSharedLease(leaseLockName(entry.contentHash));
    try {
      const blob = await this.#cas.readFile(entry.contentHash);
      if (!blob) {
        releaseLease();
        await this.#meta.deleteAsset(entry.contentHash);
        return null;
      }
      await this.#meta.touchAsset(entry.contentHash, this.#now());
      return {
        blob,
        contentHash: entry.contentHash,
        size: entry.size,
        ...(entry.formatHint ? { formatHint: entry.formatHint } : {}),
        fromCache: true,
        release: releaseLease,
      };
    } catch (err) {
      releaseLease();
      throw err;
    }
  }

  async #openWithLease(
    contentHash: string,
    size: number,
    formatHint: string | undefined,
    fromCache: boolean,
  ): Promise<AcquiredAsset> {
    const releaseLease = await this.#locks.acquireSharedLease(leaseLockName(contentHash));
    try {
      const blob = await this.#cas.readFile(contentHash);
      if (!blob) {
        releaseLease();
        throw new Error(`Committed CAS entry missing: ${contentHash}`);
      }
      return {
        blob,
        contentHash,
        size,
        ...(formatHint ? { formatHint } : {}),
        fromCache,
        release: releaseLease,
      };
    } catch (err) {
      releaseLease();
      throw err;
    }
  }
}
