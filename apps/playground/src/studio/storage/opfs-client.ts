import {
  detectStorageTier,
  sha256Hex,
  type BinaryCasStore,
  type LockManagerPort,
  type QuotaEstimate,
  type QuotaEstimatorPort,
  type StorageTier,
  type StreamWriteParams,
  type StreamWriteResult,
} from "./storage-port";
import type { OpfsWorkerRequest, OpfsWorkerResponse } from "./opfs-worker";

interface ExtendedFileHandle extends FileSystemFileHandle {
  move?: (dir: FileSystemDirectoryHandle, name: string) => Promise<void>;
}

interface IterableDirectoryHandle extends FileSystemDirectoryHandle {
  entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
}

/**
 * In-memory LockManager implementing exact shared/exclusive + `ifAvailable`
 * semantics for Node unit tests and environments without `navigator.locks`.
 */
export class InMemoryLockManager implements LockManagerPort {
  readonly #exclusive = new Set<string>();
  readonly #shared = new Map<string, number>();
  readonly #waiters = new Map<string, Array<() => void>>();

  async requestExclusive<T>(
    name: string,
    work: () => Promise<T>,
    options?: { ifAvailable?: boolean },
  ): Promise<T | null> {
    const busy = this.#exclusive.has(name) || (this.#shared.get(name) ?? 0) > 0;
    if (busy) {
      if (options?.ifAvailable) return null;
      await this.#waitFor(name);
      return this.requestExclusive(name, work, options);
    }

    this.#exclusive.add(name);
    try {
      return await work();
    } finally {
      this.#exclusive.delete(name);
      this.#notify(name);
    }
  }

  async acquireSharedLease(name: string): Promise<() => void> {
    while (this.#exclusive.has(name)) {
      await this.#waitFor(name);
    }
    this.#shared.set(name, (this.#shared.get(name) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (this.#shared.get(name) ?? 1) - 1;
      if (next <= 0) this.#shared.delete(name);
      else this.#shared.set(name, next);
      this.#notify(name);
    };
  }

  #waitFor(name: string): Promise<void> {
    return new Promise<void>((resolve) => {
      const list = this.#waiters.get(name);
      if (list) list.push(resolve);
      else this.#waiters.set(name, [resolve]);
    });
  }

  #notify(name: string): void {
    const list = this.#waiters.get(name);
    if (!list || list.length === 0) return;
    this.#waiters.delete(name);
    for (const wake of list) wake();
  }
}

/**
 * Browser Web Locks adapter (`navigator.locks`) coordinating multi-tab writes,
 * active read leases, and LRU eviction safety.
 */
export class WebLockManagerAdapter implements LockManagerPort {
  readonly #fallback = new InMemoryLockManager();

  async requestExclusive<T>(
    name: string,
    work: () => Promise<T>,
    options?: { ifAvailable?: boolean },
  ): Promise<T | null> {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks) return this.#fallback.requestExclusive(name, work, options);

    return locks.request(
      name,
      { mode: "exclusive", ...(options?.ifAvailable ? { ifAvailable: true } : {}) },
      async (lock) => {
        if (!lock) return null;
        return work();
      },
    );
  }

  async acquireSharedLease(name: string): Promise<() => void> {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks) return this.#fallback.acquireSharedLease(name);

    return new Promise<() => void>((resolveAcquired) => {
      void locks.request(name, { mode: "shared" }, () => {
        return new Promise<void>((releaseLock) => {
          let released = false;
          resolveAcquired(() => {
            if (released) return;
            released = true;
            releaseLock();
          });
        });
      });
    });
  }
}

/** Browser StorageManager quota probe. */
export class BrowserQuotaEstimator implements QuotaEstimatorPort {
  async estimate(): Promise<QuotaEstimate> {
    if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
      return { usage: 0, quota: 0 };
    }
    const res = await navigator.storage.estimate();
    return { usage: res.usage ?? 0, quota: res.quota ?? 0 };
  }

  async requestPersistence(): Promise<boolean> {
    if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
}

/**
 * Production OPFS Data Plane client:
 * - Tier 1 (`opfs-worker`): Dedicated Worker streaming 2PC via `SyncAccessHandle`
 * - Tier 2 (`opfs-writable`): Main-thread streaming 2PC via `createWritable()`
 * - Zero-copy reads via `FileHandle.getFile()` & `File.slice()` range reads
 */
export class OpfsBinaryCasStore implements BinaryCasStore {
  readonly tier: StorageTier;
  #worker: Worker | null = null;
  #reqSeq = 0;
  readonly #pending = new Map<
    number,
    {
      resolve: (value: StreamWriteResult) => void;
      reject: (reason: unknown) => void;
      onProgress?: ((progress: { loaded: number; total: number }) => void) | undefined;
    }
  >();

  constructor(tier: StorageTier = detectStorageTier()) {
    this.tier = tier;
  }

  async fetchAndCommit(params: StreamWriteParams): Promise<StreamWriteResult> {
    if (this.tier === "opfs-worker") {
      try {
        return await this.#fetchInWorker(params);
      } catch (err) {
        // If worker SyncAccessHandle is unavailable (e.g. older browser), degrade to Tier 2.
        if (
          err instanceof Error &&
          /SyncAccessHandle unavailable|Worker/i.test(err.message)
        ) {
          return this.#fetchViaWritable(params);
        }
        throw err;
      }
    }
    return this.#fetchViaWritable(params);
  }

  async putBlob(blob: Blob, txId: string): Promise<StreamWriteResult> {
    const buffer = await blob.arrayBuffer();
    const contentHash = await sha256Hex(buffer);
    const root = await navigator.storage.getDirectory();
    const casDir = await root.getDirectoryHandle("cas", { create: true });
    const shardDir = await casDir.getDirectoryHandle(contentHash.slice(0, 2), { create: true });

    try {
      await shardDir.getFileHandle(contentHash);
      return { contentHash, size: buffer.byteLength };
    } catch {
      // Not cached yet.
    }

    const tmpDir = await root.getDirectoryHandle("tmp", { create: true });
    const partName = `${txId}.part`;
    const tempHandle = (await tmpDir.getFileHandle(partName, {
      create: true,
    })) as ExtendedFileHandle;
    const writable = typeof tempHandle.createWritable === "function"
      ? await tempHandle.createWritable()
      : null;
    if (!writable) throw new Error("OPFS createWritable unavailable");
    try {
      await writable.write(buffer);
      await writable.close();
      if (typeof tempHandle.move === "function") {
        await tempHandle.move(shardDir, contentHash);
      } else {
        const dest = (await shardDir.getFileHandle(contentHash, {
          create: true,
        })) as ExtendedFileHandle;
        const dstWritable = typeof dest.createWritable === "function"
          ? await dest.createWritable()
          : null;
        if (!dstWritable) throw new Error("OPFS createWritable unavailable");
        await dstWritable.write(buffer);
        await dstWritable.close();
        await tmpDir.removeEntry(partName).catch(() => {});
      }
      return { contentHash, size: buffer.byteLength };
    } catch (err) {
      await writable.abort?.().catch(() => {});
      await tmpDir.removeEntry(partName).catch(() => {});
      throw err;
    }
  }

  async readFile(contentHash: string): Promise<Blob | null> {
    const handle = await this.#getCasHandle(contentHash);
    if (!handle) return null;
    // Zero-copy: returns a disk-backed File without loading bytes into JS heap.
    return handle.getFile();
  }

  async readRange(
    contentHash: string,
    offset: number,
    length: number,
  ): Promise<Uint8Array | null> {
    const file = await this.readFile(contentHash);
    if (!file) return null;
    const end = Math.min(file.size, Math.max(offset, offset + length));
    const slice = file.slice(Math.max(0, offset), end);
    return new Uint8Array(await slice.arrayBuffer());
  }

  async has(contentHash: string): Promise<boolean> {
    return (await this.#getCasHandle(contentHash)) !== null;
  }

  async remove(contentHash: string): Promise<void> {
    if (contentHash.length < 2) return;
    try {
      const root = await navigator.storage.getDirectory();
      const casDir = await root.getDirectoryHandle("cas");
      const shardDir = await casDir.getDirectoryHandle(contentHash.slice(0, 2));
      await shardDir.removeEntry(contentHash);
    } catch {
      // already absent
    }
  }

  async listCasHashes(): Promise<string[]> {
    const hashes: string[] = [];
    try {
      const root = await navigator.storage.getDirectory();
      const casDir = (await root.getDirectoryHandle("cas")) as IterableDirectoryHandle;
      if (!casDir.entries) return hashes;
      for await (const [, shardHandle] of casDir.entries()) {
        if (shardHandle.kind !== "directory") continue;
        const shard = shardHandle as IterableDirectoryHandle;
        if (!shard.entries) continue;
        for await (const [name, entry] of shard.entries()) {
          if (entry.kind === "file") hashes.push(name);
        }
      }
    } catch {
      // cas dir does not exist yet
    }
    return hashes;
  }

  async listTempIds(): Promise<string[]> {
    const ids: string[] = [];
    try {
      const root = await navigator.storage.getDirectory();
      const tmpDir = (await root.getDirectoryHandle("tmp")) as IterableDirectoryHandle;
      if (!tmpDir.entries) return ids;
      for await (const [name, entry] of tmpDir.entries()) {
        if (entry.kind === "file" && name.endsWith(".part")) {
          ids.push(name.slice(0, -".part".length));
        }
      }
    } catch {
      // tmp dir does not exist yet
    }
    return ids;
  }

  async removeTemp(txId: string): Promise<void> {
    try {
      const root = await navigator.storage.getDirectory();
      const tmpDir = await root.getDirectoryHandle("tmp");
      await tmpDir.removeEntry(`${txId}.part`);
    } catch {
      // already absent
    }
  }

  dispose(): void {
    if (this.#worker) {
      this.#worker.terminate();
      this.#worker = null;
    }
    for (const pending of this.#pending.values()) {
      pending.reject(new Error("OpfsBinaryCasStore disposed"));
    }
    this.#pending.clear();
  }

  async #getCasHandle(contentHash: string): Promise<FileSystemFileHandle | null> {
    if (contentHash.length < 2) return null;
    try {
      const root = await navigator.storage.getDirectory();
      const casDir = await root.getDirectoryHandle("cas");
      const shardDir = await casDir.getDirectoryHandle(contentHash.slice(0, 2));
      return await shardDir.getFileHandle(contentHash);
    } catch {
      return null;
    }
  }

  #ensureWorker(): Worker {
    if (this.#worker) return this.#worker;
    const worker = new Worker(new URL("./opfs-worker.ts", import.meta.url), {
      type: "module",
    });
    worker.addEventListener("message", (event: MessageEvent<OpfsWorkerResponse>) => {
      const msg = event.data;
      const pending = this.#pending.get(msg.id);
      if (!pending) return;
      if (msg.type === "progress") {
        pending.onProgress?.({ loaded: msg.loaded, total: msg.total });
        return;
      }
      this.#pending.delete(msg.id);
      if (msg.type === "done") {
        pending.resolve({
          contentHash: msg.contentHash,
          size: msg.size,
          ...(msg.etag ? { etag: msg.etag } : {}),
        });
        return;
      }
      const error = new Error(msg.message);
      if (msg.name) error.name = msg.name;
      pending.reject(error);
    });
    this.#worker = worker;
    return worker;
  }

  #fetchInWorker(params: StreamWriteParams): Promise<StreamWriteResult> {
    const worker = this.#ensureWorker();
    const id = ++this.#reqSeq;

    return new Promise<StreamWriteResult>((resolve, reject) => {
      const onAbort = (): void => {
        const abortMsg: OpfsWorkerRequest = { id, type: "abort" };
        worker.postMessage(abortMsg);
      };

      const cleanup = (): void => {
        params.signal?.removeEventListener("abort", onAbort);
      };

      this.#pending.set(id, {
        resolve: (result) => {
          cleanup();
          resolve(result);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
        onProgress: params.onProgress,
      });

      if (params.signal?.aborted) {
        onAbort();
        return;
      }
      params.signal?.addEventListener("abort", onAbort, { once: true });

      const req: OpfsWorkerRequest = {
        id,
        type: "fetch-and-commit",
        sourceUrl: params.sourceUrl,
        txId: params.txId,
        ...(params.expectedHash ? { expectedHash: params.expectedHash } : {}),
      };
      worker.postMessage(req);
    });
  }

  async #fetchViaWritable(params: StreamWriteParams): Promise<StreamWriteResult> {
    const response = await fetch(params.sourceUrl, {
      ...(params.signal ? { signal: params.signal } : {}),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} fetching ${params.sourceUrl}`);
    }
    const etag = response.headers.get("etag") ?? undefined;
    const totalHeader = Number(response.headers.get("content-length") ?? "0");
    const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0;

    const chunks: Uint8Array[] = [];
    let loaded = 0;
    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          loaded += value.byteLength;
          params.onProgress?.({ loaded, total });
        }
      }
    } else {
      const buf = new Uint8Array(await response.arrayBuffer());
      chunks.push(buf);
      loaded = buf.byteLength;
      params.onProgress?.({ loaded, total: total || loaded });
    }

    const blob = new Blob(chunks as BlobPart[]);
    const res = await this.putBlob(blob, params.txId);
    if (params.expectedHash && res.contentHash !== params.expectedHash) {
      await this.remove(res.contentHash);
      throw new Error(
        `Integrity mismatch for ${params.sourceUrl}: expected ${params.expectedHash}, got ${res.contentHash}`,
      );
    }
    return {
      ...res,
      ...(etag ? { etag } : {}),
    };
  }
}
