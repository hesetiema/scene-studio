import { detectStorageTier, type StorageDegradationEvent } from "./storage-port";
import { IndexedDbMetadataStore, InMemoryMetadataStore } from "./idb-meta";
import {
  BrowserQuotaEstimator,
  InMemoryLockManager,
  OpfsBinaryCasStore,
  WebLockManagerAdapter,
} from "./opfs-client";
import { AssetStorageCoordinator } from "./quota-lru";

export * from "./storage-port";
export * from "./idb-meta";
export * from "./opfs-client";
export * from "./quota-lru";
export * from "./opfs-asset-resolver";

export interface BrowserStorageOptions {
  readonly maxBytes?: number;
  readonly highWaterRatio?: number;
  readonly lowWaterRatio?: number;
  readonly onDegraded?: (event: StorageDegradationEvent) => void;
}

/**
 * Factory for the browser-ready OPFS + IndexedDB + Web Locks storage coordinator.
 * Automatically probes capabilities and degrades cleanly when OPFS is absent.
 */
export function createBrowserAssetStorage(
  options: BrowserStorageOptions = {},
): AssetStorageCoordinator {
  const tier = detectStorageTier();
  const meta =
    tier === "passthrough" || typeof indexedDB === "undefined"
      ? new InMemoryMetadataStore()
      : new IndexedDbMetadataStore();
  const cas = new OpfsBinaryCasStore(tier);
  const locks =
    typeof navigator !== "undefined" && navigator.locks
      ? new WebLockManagerAdapter()
      : new InMemoryLockManager();
  const quota = new BrowserQuotaEstimator();

  return new AssetStorageCoordinator({
    meta,
    cas,
    locks,
    quota,
    ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
    ...(options.highWaterRatio !== undefined ? { highWaterRatio: options.highWaterRatio } : {}),
    ...(options.lowWaterRatio !== undefined ? { lowWaterRatio: options.lowWaterRatio } : {}),
    ...(options.onDegraded ? { onDegraded: options.onDegraded } : {}),
  });
}
