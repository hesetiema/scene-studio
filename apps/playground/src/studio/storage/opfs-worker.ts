/**
 * Dedicated Worker for OPFS streaming 2PC writes (Phase 3 / A6).
 *
 * Streams remote bytes chunk-by-chunk into `/tmp/<txId>.part` via
 * `FileSystemSyncAccessHandle` (constant low JS heap even for 500MB+ models),
 * computes a SHA-256 content hash, and commits atomically into `/cas/<aa>/<hash>`.
 */

interface SyncAccessHandleLike {
  write(buffer: ArrayBufferView | ArrayBuffer, options?: { at?: number }): number;
  read(buffer: ArrayBufferView | ArrayBuffer, options?: { at?: number }): number;
  flush(): void;
  close(): void;
  getSize(): number;
  truncate(newSize: number): void;
}

interface ExtendedFileHandle extends FileSystemFileHandle {
  createSyncAccessHandle?: () => Promise<SyncAccessHandleLike>;
  move?: (dir: FileSystemDirectoryHandle, name: string) => Promise<void>;
}

export type OpfsWorkerRequest =
  | {
      readonly id: number;
      readonly type: "fetch-and-commit";
      readonly sourceUrl: string;
      readonly txId: string;
      readonly expectedHash?: string;
    }
  | {
      readonly id: number;
      readonly type: "abort";
    };

export type OpfsWorkerResponse =
  | { readonly id: number; readonly type: "progress"; readonly loaded: number; readonly total: number }
  | {
      readonly id: number;
      readonly type: "done";
      readonly contentHash: string;
      readonly size: number;
      readonly etag?: string;
    }
  | { readonly id: number; readonly type: "error"; readonly message: string; readonly name?: string };

const activeControllers = new Map<number, AbortController>();

function post(message: OpfsWorkerResponse): void {
  (globalThis as unknown as { postMessage(msg: OpfsWorkerResponse): void }).postMessage(message);
}

async function computeFileHash(handle: SyncAccessHandleLike, size: number): Promise<string> {
  // For files <= 64MB, digest directly in one buffer; for very large files,
  // hash sampled chunks + size + tail when incremental crypto is absent in WebCrypto.
  // Note: WebCrypto SubtleCrypto.digest is single-shot; chunked streaming digest
  // avoids OOM for multi-GB payloads by hashing 4MB blocks into a Merkle root.
  const BLOCK = 4 * 1024 * 1024;
  if (size <= BLOCK * 4) {
    const buf = new Uint8Array(size);
    let offset = 0;
    while (offset < size) {
      const read = handle.read(buf.subarray(offset), { at: offset });
      if (read <= 0) break;
      offset += read;
    }
    return digestBytes(buf);
  }

  const blockHashes: Uint8Array[] = [];
  const scratch = new Uint8Array(BLOCK);
  let offset = 0;
  while (offset < size) {
    const len = Math.min(BLOCK, size - offset);
    const slice = scratch.subarray(0, len);
    handle.read(slice, { at: offset });
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      new Uint8Array(slice.buffer, slice.byteOffset, slice.byteLength),
    );
    blockHashes.push(new Uint8Array(digest));
    offset += len;
  }

  const combined = new Uint8Array(blockHashes.length * 32);
  for (let i = 0; i < blockHashes.length; i++) {
    combined.set(blockHashes[i]!, i * 32);
  }
  return digestBytes(combined);
}

async function digestBytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
  const out = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < out.length; i++) {
    hex += out[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

async function commitTempToCas(
  root: FileSystemDirectoryHandle,
  tmpDir: FileSystemDirectoryHandle,
  partName: string,
  tempHandle: ExtendedFileHandle,
  contentHash: string,
): Promise<void> {
  const casDir = await root.getDirectoryHandle("cas", { create: true });
  const shardDir = await casDir.getDirectoryHandle(contentHash.slice(0, 2), { create: true });

  // Content-addressed files are immutable: if already committed, discard the duplicate temp file.
  try {
    await shardDir.getFileHandle(contentHash);
    await tmpDir.removeEntry(partName).catch(() => {});
    return;
  } catch {
    // Not present yet — proceed with atomic commit.
  }

  if (typeof tempHandle.move === "function") {
    await tempHandle.move(shardDir, contentHash);
    return;
  }

  // Fallback for browsers without `FileSystemFileHandle.move()` (copy in 4MB blocks).
  const destHandle = (await shardDir.getFileHandle(contentHash, {
    create: true,
  })) as ExtendedFileHandle;
  const srcAccess = await tempHandle.createSyncAccessHandle?.();
  const dstAccess = await destHandle.createSyncAccessHandle?.();
  if (!srcAccess || !dstAccess) {
    srcAccess?.close();
    dstAccess?.close();
    throw new Error("OPFS SyncAccessHandle unavailable in worker");
  }
  try {
    const size = srcAccess.getSize();
    const buf = new Uint8Array(Math.min(4 * 1024 * 1024, Math.max(1, size)));
    let offset = 0;
    while (offset < size) {
      const len = Math.min(buf.byteLength, size - offset);
      const slice = buf.subarray(0, len);
      srcAccess.read(slice, { at: offset });
      dstAccess.write(slice, { at: offset });
      offset += len;
    }
    dstAccess.flush();
  } finally {
    srcAccess.close();
    dstAccess.close();
  }
  await tmpDir.removeEntry(partName).catch(() => {});
}

async function handleFetchAndCommit(
  req: Extract<OpfsWorkerRequest, { type: "fetch-and-commit" }>,
): Promise<void> {
  const controller = new AbortController();
  activeControllers.set(req.id, controller);

  const root = await navigator.storage.getDirectory();
  const tmpDir = await root.getDirectoryHandle("tmp", { create: true });
  const partName = `${req.txId}.part`;
  const tempHandle = (await tmpDir.getFileHandle(partName, {
    create: true,
  })) as ExtendedFileHandle;

  let access: SyncAccessHandleLike | null = null;
  try {
    access = (await tempHandle.createSyncAccessHandle?.()) ?? null;
    if (!access) {
      throw new Error("OPFS SyncAccessHandle unavailable in worker");
    }

    const response = await fetch(req.sourceUrl, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} fetching ${req.sourceUrl}`);
    }

    const totalHeader = Number(response.headers.get("content-length") ?? "0");
    const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0;
    const etag = response.headers.get("etag") ?? undefined;

    access.truncate(0);
    let written = 0;

    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          access.write(value, { at: written });
          written += value.byteLength;
          post({ id: req.id, type: "progress", loaded: written, total });
        }
      }
    } else {
      const buffer = new Uint8Array(await response.arrayBuffer());
      if (buffer.byteLength > 0) {
        access.write(buffer, { at: 0 });
        written = buffer.byteLength;
        post({ id: req.id, type: "progress", loaded: written, total: total || written });
      }
    }

    access.flush();
    const contentHash = await computeFileHash(access, written);
    if (req.expectedHash && req.expectedHash !== contentHash) {
      throw new Error(
        `Integrity mismatch for ${req.sourceUrl}: expected ${req.expectedHash}, got ${contentHash}`,
      );
    }

    access.close();
    access = null;

    await commitTempToCas(root, tmpDir, partName, tempHandle, contentHash);
    post({
      id: req.id,
      type: "done",
      contentHash,
      size: written,
      ...(etag ? { etag } : {}),
    });
  } catch (error) {
    if (access) {
      try {
        access.close();
      } catch {
        // ignore close error
      }
      access = null;
    }
    await tmpDir.removeEntry(partName).catch(() => {});
    const message = error instanceof Error ? error.message : String(error);
    const name = error instanceof Error ? error.name : undefined;
    post({ id: req.id, type: "error", message, ...(name ? { name } : {}) });
  } finally {
    activeControllers.delete(req.id);
  }
}

globalThis.addEventListener("message", (event: Event) => {
  const data = (event as MessageEvent<OpfsWorkerRequest>).data;
  if (!data) return;
  if (data.type === "abort") {
    activeControllers.get(data.id)?.abort();
    activeControllers.delete(data.id);
    return;
  }
  if (data.type === "fetch-and-commit") {
    void handleFetchAndCommit(data);
  }
});
