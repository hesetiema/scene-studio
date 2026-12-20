/**
 * Active lease returned by {@link LatestTaskGuard.begin}.
 *
 * Callers check `lease.isCurrent()` after every `await` before committing
 * state or uploading GPU resources; stale results dispose themselves instead
 * of overwriting a newer request.
 */
export interface LatestTaskLease {
  readonly token: number;
  readonly signal?: AbortSignal;
  /** `true` only while this task is still the latest and the guard is alive. */
  isCurrent(): boolean;
}

/**
 * Last-call-wins concurrency guard for async transitions (HDR/skybox swaps,
 * asset/floor switches, async probes). Zero DOM, zero renderer dependency.
 */
export class LatestTaskGuard {
  #token = 0;
  #controller: AbortController | null = null;
  #disposed = false;

  get token(): number {
    return this.#token;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  begin(): LatestTaskLease {
    this.#abortCurrent();
    if (this.#disposed) {
      const token = ++this.#token;
      return {
        token,
        isCurrent: () => false,
      };
    }
    const token = ++this.#token;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    this.#controller = controller;
    return {
      token,
      ...(controller ? { signal: controller.signal } : {}),
      isCurrent: () => !this.#disposed && token === this.#token,
    };
  }

  /** Invalidate any in-flight lease without disposing the guard. */
  cancel(): void {
    this.#abortCurrent();
    this.#token += 1;
  }

  /** Permanently invalidate all current and future leases. Idempotent. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#abortCurrent();
    this.#token += 1;
  }

  #abortCurrent(): void {
    if (this.#controller) {
      try {
        this.#controller.abort();
      } catch {
        // abort is best-effort
      }
      this.#controller = null;
    }
  }
}
