import { describe, expect, it, vi } from "vitest";
import {
  AssetCache,
  createResolverAssetLoader,
  type MinimalGltfLoader,
} from "@scenio/scene-editor";
import {
  AssetStorageCoordinator,
  createOpfsAssetResolver,
  InMemoryLockManager,
  InMemoryMetadataStore,
  sha256Hex,
  type BinaryCasStore,
  type QuotaEstimate,
  type StreamWriteParams,
  type StreamWriteResult,
} from "../../src/studio/storage";

/**
 * Deterministic in-memory BinaryCasStore simulating OPFS `/cas/` + `/tmp/` 2PC
 * semantics so every failure mode (orphans, concurrent downloads, lease-locked
 * LRU eviction, quota exhaustion) runs in plain Node without a browser.
 */
class MockCasStore implements BinaryCasStore {
  readonly tier = "opfs-worker" as const;
  readonly cas = new Map<string, Uint8Array>();
  readonly temps = new Map<string, Uint8Array>();
  readonly fetchCalls: string[] = [];
  failFetchWith: Error | null = null;
  readonly remotePayloads = new Map<string, Uint8Array>();

  async fetchAndCommit(params: StreamWriteParams): Promise<StreamWriteResult> {
    this.fetchCalls.push(params.sourceUrl);
    if (params.signal?.aborted) {
      throw new Error("Aborted");
    }
    if (this.failFetchWith) throw this.failFetchWith;

    const bytes = this.remotePayloads.get(params.sourceUrl);
    if (!bytes) throw new Error(`404: ${params.sourceUrl}`);

    // Stage into `/tmp/<txId>.part` first (2PC phase 1).
    this.temps.set(params.txId, bytes);
    params.onProgress?.({ loaded: bytes.byteLength, total: bytes.byteLength });

    const contentHash = await sha256Hex(bytes);
    if (params.expectedHash && params.expectedHash !== contentHash) {
      this.temps.delete(params.txId);
      throw new Error("Integrity mismatch");
    }

    // Atomic commit into `/cas/` (2PC phase 2).
    if (!this.cas.has(contentHash)) {
      this.cas.set(contentHash, new Uint8Array(bytes));
    }
    this.temps.delete(params.txId);
    return { contentHash, size: bytes.byteLength, etag: `"${contentHash.slice(0, 8)}"` };
  }

  async putBlob(blob: Blob, txId: string): Promise<StreamWriteResult> {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    this.temps.set(txId, bytes);
    const contentHash = await sha256Hex(bytes);
    if (!this.cas.has(contentHash)) {
      this.cas.set(contentHash, bytes);
    }
    this.temps.delete(txId);
    return { contentHash, size: bytes.byteLength };
  }

  async readFile(contentHash: string): Promise<Blob | null> {
    const bytes = this.cas.get(contentHash);
    if (!bytes) return null;
    return new Blob([bytes as BlobPart]);
  }

  async readRange(
    contentHash: string,
    offset: number,
    length: number,
  ): Promise<Uint8Array | null> {
    const bytes = this.cas.get(contentHash);
    if (!bytes) return null;
    return bytes.slice(offset, offset + length);
  }

  async has(contentHash: string): Promise<boolean> {
    return this.cas.has(contentHash);
  }

  async remove(contentHash: string): Promise<void> {
    this.cas.delete(contentHash);
  }

  async listCasHashes(): Promise<string[]> {
    return [...this.cas.keys()];
  }

  async listTempIds(): Promise<string[]> {
    return [...this.temps.keys()];
  }

  async removeTemp(txId: string): Promise<void> {
    this.temps.delete(txId);
  }
}

function makeHarness(options: { maxBytes?: number; quota?: QuotaEstimate } = {}) {
  let clock = 1_000;
  const meta = new InMemoryMetadataStore();
  const cas = new MockCasStore();
  const locks = new InMemoryLockManager();
  const degraded: Array<{ reason: string }> = [];
  const coordinator = new AssetStorageCoordinator({
    meta,
    cas,
    locks,
    quota: {
      estimate: async () => options.quota ?? { usage: 0, quota: 0 },
    },
    ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
    highWaterRatio: 0.8,
    lowWaterRatio: 0.5,
    now: () => (clock += 100),
    onDegraded: (evt) => degraded.push({ reason: evt.reason }),
  });
  return { meta, cas, locks, coordinator, degraded };
}

describe("AssetStorageCoordinator (OPFS CAS + IDB + Web Locks)", () => {
  it("streams on cold miss, serves zero-copy hit on second acquire, and deduplicates concurrent tabs", async () => {
    const { cas, coordinator } = makeHarness();
    cas.remotePayloads.set("https://cdn.example/robot.glb", new Uint8Array([1, 2, 3, 4, 5, 6]));

    // Two tabs concurrently request the exact same asset → only 1 remote fetch.
    const [a, b] = await Promise.all([
      coordinator.acquireAsset("robot", "https://cdn.example/robot.glb", { formatHint: "glb" }),
      coordinator.acquireAsset("robot", "https://cdn.example/robot.glb", { formatHint: "glb" }),
    ]);

    expect(cas.fetchCalls).toHaveLength(1);
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.fromCache || b.fromCache).toBe(true);
    expect(await a.blob.arrayBuffer()).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6]).buffer);

    // Random-access Range read works cleanly for chunked BIM/point-cloud payloads.
    const slice = await coordinator.readRange(a.contentHash, 2, 3);
    expect(Array.from(slice ?? [])).toEqual([3, 4, 5]);

    a.release();
    b.release();
  });

  it("evicts oldest unpinned unleased entries under quota pressure while protecting active leases and pinned assets", async () => {
    const { cas, coordinator } = makeHarness({ maxBytes: 100 });
    cas.remotePayloads.set("https://cdn.example/a.glb", new Uint8Array(35).fill(1));
    cas.remotePayloads.set("https://cdn.example/b.glb", new Uint8Array(35).fill(2));
    cas.remotePayloads.set("https://cdn.example/c.glb", new Uint8Array(35).fill(3));

    const leaseA = await coordinator.acquireAsset("a", "https://cdn.example/a.glb");
    const leaseB = await coordinator.acquireAsset("b", "https://cdn.example/b.glb");
    await coordinator.setPinned(leaseA.contentHash, true);

    // Release A (pinned, must survive), keep B leased (must survive while active).
    leaseA.release();

    // Acquiring C pushes total usage past 80 bytes (highWater): neither A (pinned) nor B (leased) can be evicted.
    const leaseC = await coordinator.acquireAsset("c", "https://cdn.example/c.glb");
    expect(await cas.has(leaseA.contentHash)).toBe(true);
    expect(await cas.has(leaseB.contentHash)).toBe(true);

    // Now release B and trigger quota check: B is unpinned & unleased → gets evicted cleanly.
    leaseB.release();
    const report = await coordinator.ensureQuota();
    expect(report.evictedCount).toBe(1);
    expect(report.freedBytes).toBe(35);
    expect(await cas.has(leaseB.contentHash)).toBe(false);
    expect(await cas.has(leaseA.contentHash)).toBe(true);
    expect(await cas.has(leaseC.contentHash)).toBe(true);

    leaseC.release();
  });

  it("sweeps orphan temps, orphan CAS files, and dangling metadata on boot GC", async () => {
    const { meta, cas, coordinator } = makeHarness();

    // Seed an abandoned temp file, an orphan CAS binary, and a dangling metadata entry.
    cas.temps.set("crashed-tx-1", new Uint8Array([9, 9]));
    cas.cas.set("deadbeef".repeat(8), new Uint8Array([7, 7, 7]));
    await meta.putAsset({
      contentHash: "11111111".repeat(8),
      assetId: "missing-bin",
      sourceUrl: "https://cdn.example/missing.glb",
      size: 10,
      state: "ready",
      lastAccessAt: 100,
      pinned: false,
    });

    const report = await coordinator.sweepOrphans();
    expect(report).toEqual({
      removedTemps: 1,
      removedOrphanCas: 1,
      removedDanglingMeta: 1,
    });
    expect(cas.temps.size).toBe(0);
    expect(cas.cas.size).toBe(0);
    expect(await meta.listAssets()).toHaveLength(0);
  });

  it("persists multi-file bundles and lightweight JSON document drafts", async () => {
    const { coordinator } = makeHarness();
    const manifest = await coordinator.persistBundle(
      "house-bundle",
      "scene.gltf",
      "gltf",
      new Map([
        ["scene.gltf", new Blob(['{"asset":{"version":"2.0"}}'])],
        ["scene.bin", new Blob([new Uint8Array([10, 20, 30])])],
      ]),
    );
    expect(manifest.primaryHash).toBe(manifest.files["scene.gltf"]);
    expect(Object.keys(manifest.files).sort()).toEqual(["scene.bin", "scene.gltf"]);

    await coordinator.saveDraft({
      sceneId: "scene-42",
      baseRevision: 3,
      dirty: true,
      json: '{"sceneId":"scene-42"}',
      updatedAt: 500,
    });
    const draft = await coordinator.loadDraft("scene-42");
    expect(draft?.baseRevision).toBe(3);
    await coordinator.clearDraft("scene-42");
    expect(await coordinator.loadDraft("scene-42")).toBeNull();
  });
});

describe("createOpfsAssetResolver + SDK AssetCache integration", () => {
  it("hands ResolvedAssetHandle to SDK AssetCache and revokes Blob URL + Web Lock on final release", async () => {
    const { cas, coordinator } = makeHarness({ maxBytes: 20 });
    cas.remotePayloads.set("https://cdn.example/hero.glb", new Uint8Array(25).fill(42));

    let urlSeq = 0;
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];

    const resolver = createOpfsAssetResolver({
      storage: coordinator,
      resolveRemoteUrl: (id) => `https://cdn.example/${id}.glb`,
      createObjectUrl: () => {
        const url = `blob:https://app.test/opfs-${++urlSeq}`;
        createdUrls.push(url);
        return url;
      },
      revokeObjectUrl: (url) => {
        revokedUrls.push(url);
      },
    });

    const gltfLoader: MinimalGltfLoader = {
      loadAsync: vi.fn(async (url: string) => ({
        scene: { isObject3D: true, uuid: url },
      })),
    };

    const cache = new AssetCache(createResolverAssetLoader({ resolver, gltfLoader }));

    // Retain loads via OPFS CAS blob URL with explicit formatHint.
    await cache.retain("hero");
    expect(createdUrls).toEqual(["blob:https://app.test/opfs-1"]);
    expect(gltfLoader.loadAsync).toHaveBeenCalledWith("blob:https://app.test/opfs-1");

    // While retained in AssetCache, the Web Lock read lease prevents LRU eviction!
    const blockedEviction = await coordinator.ensureQuota();
    expect(blockedEviction.evictedCount).toBe(0);
    expect(blockedEviction.skippedActiveLeases).toBe(1);

    // Releasing AssetCache refCount to 0 revokes the Blob URL and drops the Web Lock lease.
    cache.release("hero");
    expect(revokedUrls).toEqual(["blob:https://app.test/opfs-1"]);

    // Now the lease is released, so quota eviction can safely reclaim the disk entry.
    const afterRelease = await coordinator.ensureQuota();
    expect(afterRelease.evictedCount).toBe(1);
  });

  it("degrades transparently to the direct remote URL when OPFS write throws QuotaExceededError", async () => {
    const { cas, coordinator, degraded } = makeHarness();
    const quotaErr = new Error("Storage quota exceeded");
    quotaErr.name = "QuotaExceededError";
    cas.failFetchWith = quotaErr;

    const resolver = createOpfsAssetResolver({
      storage: coordinator,
      resolveRemoteUrl: (id) => `https://cdn.example/${id}.glb`,
    });

    const resolved = await resolver.resolve("huge-model");
    expect(resolved).toBe("https://cdn.example/huge-model.glb");
    expect(degraded).toHaveLength(1);
    expect(degraded[0]?.reason).toContain("huge-model");
  });
});
