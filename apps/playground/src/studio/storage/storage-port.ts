/**
 * Storage layer ports & capability tier detection (Phase 3 / A6).
 *
 * Strictly host-side (never imported by `@scenio/scene-editor` core/runtime):
 * separates Control Plane (IndexedDB metadata) from Data Plane (OPFS immutable
 * CAS binaries) and Cross-Tab Coordination (Web Locks).
 */

export type StorageTier = "opfs-worker" | "opfs-writable" | "passthrough";

export interface AssetIndexEntry {
  /** SHA-256 hex digest (CAS primary key). */
  readonly contentHash: string;
  /** Logical document asset id that last resolved to this content. */
  readonly assetId: string;
  /** Original remote URL used to populate this entry. */
  readonly sourceUrl: string;
  /** Byte length on disk. */
  readonly size: number;
  /** Normalized extension hint (e.g. "glb", "hdr", "ktx2"). */
  readonly formatHint?: string;
  /** Optional HTTP ETag for cache revalidation. */
  readonly etag?: string;
  readonly state: "downloading" | "ready";
  /** Monotonic / wall timestamp (ms) updated on every cache hit for LRU eviction. */
  lastAccessAt: number;
  /** Pinned assets are exempt from automatic LRU eviction. */
  pinned: boolean;
}

/** Multi-file bundle manifest (e.g. `.gltf` + `.bin` + textures stored in CAS). */
export interface BundleManifestEntry {
  readonly assetId: string;
  readonly primaryHash: string;
  readonly format: string;
  /** Relative URI → CAS contentHash. */
  readonly files: Readonly<Record<string, string>>;
  readonly updatedAt: number;
}

/** Local hot-save draft for crash recovery (document stays JSON, never binary). */
export interface DocumentDraftEntry {
  readonly sceneId: string;
  readonly baseRevision: number;
  readonly dirty: boolean;
  readonly json: string;
  readonly updatedAt: number;
}

export interface StorageProgress {
  readonly loaded: number;
  readonly total: number;
}

export interface StreamWriteParams {
  readonly txId: string;
  readonly sourceUrl: string;
  readonly expectedHash?: string;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: StorageProgress) => void;
}

export interface StreamWriteResult {
  readonly contentHash: string;
  readonly size: number;
  readonly etag?: string;
}

/** Control plane port (IndexedDB in production, in-memory in tests). */
export interface MetadataStore {
  getAssetByHash(contentHash: string): Promise<AssetIndexEntry | null>;
  getAssetById(assetId: string): Promise<AssetIndexEntry | null>;
  listAssets(): Promise<AssetIndexEntry[]>;
  putAsset(entry: AssetIndexEntry): Promise<void>;
  touchAsset(contentHash: string, timestamp: number): Promise<void>;
  deleteAsset(contentHash: string): Promise<void>;

  getBundle(assetId: string): Promise<BundleManifestEntry | null>;
  putBundle(entry: BundleManifestEntry): Promise<void>;
  deleteBundle(assetId: string): Promise<void>;

  getDraft(sceneId: string): Promise<DocumentDraftEntry | null>;
  putDraft(entry: DocumentDraftEntry): Promise<void>;
  deleteDraft(sceneId: string): Promise<void>;
}

/** Data plane port (OPFS immutable CAS in production, in-memory in tests). */
export interface BinaryCasStore {
  readonly tier: StorageTier;
  /**
   * Stream remote bytes into `/tmp/<txId>.part`, compute SHA-256, and atomically
   * commit into `/cas/<aa>/<hash>`. Never overwrites an existing committed CAS file.
   */
  fetchAndCommit(params: StreamWriteParams): Promise<StreamWriteResult>;
  /** Write an already-available Blob/File directly into CAS via 2PC temp → commit. */
  putBlob(blob: Blob, txId: string): Promise<StreamWriteResult>;
  /** Zero-copy disk-backed File/Blob handle, or `null` if absent. */
  readFile(contentHash: string): Promise<Blob | null>;
  /** Random-access byte slice (for chunked BIM / point-cloud assets). */
  readRange(contentHash: string, offset: number, length: number): Promise<Uint8Array | null>;
  has(contentHash: string): Promise<boolean>;
  remove(contentHash: string): Promise<void>;
  listCasHashes(): Promise<string[]>;
  listTempIds(): Promise<string[]>;
  removeTemp(txId: string): Promise<void>;
  dispose?(): void;
}

/** Cross-tab lock arbitration port (Web Locks API in production, in-memory in tests). */
export interface LockManagerPort {
  requestExclusive<T>(
    name: string,
    work: () => Promise<T>,
    options?: { ifAvailable?: boolean },
  ): Promise<T | null>;
  /**
   * Acquire a shared read lease held open until the returned `release()` is invoked.
   * In browsers backed by Web Locks, tab crashes release the lock automatically.
   */
  acquireSharedLease(name: string): Promise<() => void>;
}

export interface QuotaEstimate {
  readonly usage: number;
  readonly quota: number;
}

export interface QuotaEstimatorPort {
  estimate(): Promise<QuotaEstimate>;
  requestPersistence?(): Promise<boolean>;
}

export interface StorageDegradationEvent {
  readonly tier: StorageTier;
  readonly reason: string;
  readonly cause?: unknown;
}

/** Probe browser storage capabilities without mutating disk or throwing. */
export function detectStorageTier(): StorageTier {
  if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) {
    return "passthrough";
  }
  if (typeof Worker === "function") {
    return "opfs-worker";
  }
  if (
    typeof FileSystemFileHandle !== "undefined" &&
    "createWritable" in FileSystemFileHandle.prototype
  ) {
    return "opfs-writable";
  }
  return "passthrough";
}

/** Compute lowercase SHA-256 hex digest using WebCrypto (works in browsers & Node 24+). */
export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const view =
    data instanceof Uint8Array
      ? new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", view);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}
