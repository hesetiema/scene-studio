import type {
  AssetIndexEntry,
  BundleManifestEntry,
  DocumentDraftEntry,
  MetadataStore,
} from "./storage-port";

const DB_NAME = "scene-studio-storage";
const DB_VERSION = 1;

const STORE_ASSETS = "asset_index";
const STORE_BUNDLES = "bundle_manifest";
const STORE_DRAFTS = "documents";

/**
 * Pure in-memory MetadataStore used by Node unit tests and passthrough fallbacks.
 */
export class InMemoryMetadataStore implements MetadataStore {
  readonly #assets = new Map<string, AssetIndexEntry>();
  readonly #bundles = new Map<string, BundleManifestEntry>();
  readonly #drafts = new Map<string, DocumentDraftEntry>();

  async getAssetByHash(contentHash: string): Promise<AssetIndexEntry | null> {
    const found = this.#assets.get(contentHash);
    return found ? { ...found } : null;
  }

  async getAssetById(assetId: string): Promise<AssetIndexEntry | null> {
    let best: AssetIndexEntry | null = null;
    for (const entry of this.#assets.values()) {
      if (entry.assetId !== assetId) continue;
      if (!best || entry.lastAccessAt > best.lastAccessAt) best = entry;
    }
    return best ? { ...best } : null;
  }

  async listAssets(): Promise<AssetIndexEntry[]> {
    return [...this.#assets.values()].map((entry) => ({ ...entry }));
  }

  async putAsset(entry: AssetIndexEntry): Promise<void> {
    this.#assets.set(entry.contentHash, { ...entry });
  }

  async touchAsset(contentHash: string, timestamp: number): Promise<void> {
    const found = this.#assets.get(contentHash);
    if (found) found.lastAccessAt = timestamp;
  }

  async deleteAsset(contentHash: string): Promise<void> {
    this.#assets.delete(contentHash);
  }

  async getBundle(assetId: string): Promise<BundleManifestEntry | null> {
    const found = this.#bundles.get(assetId);
    return found ? { ...found, files: { ...found.files } } : null;
  }

  async putBundle(entry: BundleManifestEntry): Promise<void> {
    this.#bundles.set(entry.assetId, { ...entry, files: { ...entry.files } });
  }

  async deleteBundle(assetId: string): Promise<void> {
    this.#bundles.delete(assetId);
  }

  async getDraft(sceneId: string): Promise<DocumentDraftEntry | null> {
    const found = this.#drafts.get(sceneId);
    return found ? { ...found } : null;
  }

  async putDraft(entry: DocumentDraftEntry): Promise<void> {
    this.#drafts.set(entry.sceneId, { ...entry });
  }

  async deleteDraft(sceneId: string): Promise<void> {
    this.#drafts.delete(sceneId);
  }
}

/**
 * Browser Control Plane backed by IndexedDB (small structured records only;
 * binary payloads live exclusively in OPFS CAS).
 */
export class IndexedDbMetadataStore implements MetadataStore {
  readonly #dbName: string;
  #dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName = DB_NAME) {
    this.#dbName = dbName;
  }

  async getAssetByHash(contentHash: string): Promise<AssetIndexEntry | null> {
    const db = await this.#open();
    const res = await this.#run<AssetIndexEntry | undefined>(
      db,
      STORE_ASSETS,
      "readonly",
      (store) => store.get(contentHash),
    );
    return res ?? null;
  }

  async getAssetById(assetId: string): Promise<AssetIndexEntry | null> {
    const db = await this.#open();
    const list = await this.#run<AssetIndexEntry[]>(db, STORE_ASSETS, "readonly", (store) =>
      store.index("by_assetId").getAll(assetId),
    );
    if (!list || list.length === 0) return null;
    list.sort((a, b) => b.lastAccessAt - a.lastAccessAt);
    return list[0] ?? null;
  }

  async listAssets(): Promise<AssetIndexEntry[]> {
    const db = await this.#open();
    return (await this.#run<AssetIndexEntry[]>(db, STORE_ASSETS, "readonly", (s) => s.getAll())) ?? [];
  }

  async putAsset(entry: AssetIndexEntry): Promise<void> {
    const db = await this.#open();
    await this.#run(db, STORE_ASSETS, "readwrite", (store) => store.put(entry));
  }

  async touchAsset(contentHash: string, timestamp: number): Promise<void> {
    const existing = await this.getAssetByHash(contentHash);
    if (!existing) return;
    await this.putAsset({ ...existing, lastAccessAt: timestamp });
  }

  async deleteAsset(contentHash: string): Promise<void> {
    const db = await this.#open();
    await this.#run(db, STORE_ASSETS, "readwrite", (store) => store.delete(contentHash));
  }

  async getBundle(assetId: string): Promise<BundleManifestEntry | null> {
    const db = await this.#open();
    const res = await this.#run<BundleManifestEntry | undefined>(
      db,
      STORE_BUNDLES,
      "readonly",
      (store) => store.get(assetId),
    );
    return res ?? null;
  }

  async putBundle(entry: BundleManifestEntry): Promise<void> {
    const db = await this.#open();
    await this.#run(db, STORE_BUNDLES, "readwrite", (store) => store.put(entry));
  }

  async deleteBundle(assetId: string): Promise<void> {
    const db = await this.#open();
    await this.#run(db, STORE_BUNDLES, "readwrite", (store) => store.delete(assetId));
  }

  async getDraft(sceneId: string): Promise<DocumentDraftEntry | null> {
    const db = await this.#open();
    const res = await this.#run<DocumentDraftEntry | undefined>(
      db,
      STORE_DRAFTS,
      "readonly",
      (store) => store.get(sceneId),
    );
    return res ?? null;
  }

  async putDraft(entry: DocumentDraftEntry): Promise<void> {
    const db = await this.#open();
    await this.#run(db, STORE_DRAFTS, "readwrite", (store) => store.put(entry));
  }

  async deleteDraft(sceneId: string): Promise<void> {
    const db = await this.#open();
    await this.#run(db, STORE_DRAFTS, "readwrite", (store) => store.delete(sceneId));
  }

  #open(): Promise<IDBDatabase> {
    if (this.#dbPromise) return this.#dbPromise;
    this.#dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB is unavailable in this environment"));
        return;
      }
      const request = indexedDB.open(this.#dbName, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_ASSETS)) {
          const assets = db.createObjectStore(STORE_ASSETS, { keyPath: "contentHash" });
          assets.createIndex("by_assetId", "assetId", { unique: false });
          assets.createIndex("by_lastAccessAt", "lastAccessAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_BUNDLES)) {
          db.createObjectStore(STORE_BUNDLES, { keyPath: "assetId" });
        }
        if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
          db.createObjectStore(STORE_DRAFTS, { keyPath: "sceneId" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        this.#dbPromise = null;
        reject(request.error ?? new Error("Failed to open IndexedDB"));
      };
    });
    return this.#dbPromise;
  }

  #run<T>(
    db: IDBDatabase,
    storeName: string,
    mode: IDBTransactionMode,
    op: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const req = op(tx.objectStore(storeName));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error(`IndexedDB request failed on ${storeName}`));
    });
  }
}
