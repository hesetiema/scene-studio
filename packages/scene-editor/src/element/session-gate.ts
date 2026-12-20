import { SceneEditorError, SceneErrorCode } from "../core/events/errors";

/** Lifecycle & interaction phase of a `<scene-editor>` session. */
export type SessionPhase = "booting" | "viewing" | "editing" | "exporting" | "disposed";

/** Effective element mode synced into {@link SessionGate}. */
export type SessionGateMode = "viewer" | "editor";

/** Capability classes arbitrated by {@link SessionGate}. */
export type GateCapability =
  | "navigate"
  | "preview"
  | "edit"
  | "persist-view"
  | "load"
  | "export";

/**
 * Centralized interaction/lifecycle state machine for `<scene-editor>` (A7).
 *
 * Keeps mode gating (`viewer` vs `editor`), export freezing (`exporting`), and
 * init/disconnect lifecycle in one zero-DOM module instead of scattering raw
 * boolean checks across element methods.
 */
export class SessionGate {
  #ready = false;
  #disposed = false;
  #exporting = false;
  #mode: SessionGateMode = "editor";

  get phase(): SessionPhase {
    if (this.#disposed) return "disposed";
    if (this.#exporting) return "exporting";
    if (!this.#ready) return "booting";
    return this.#mode === "viewer" ? "viewing" : "editing";
  }

  get mode(): SessionGateMode {
    return this.#mode;
  }

  get exporting(): boolean {
    return this.#exporting;
  }

  get ready(): boolean {
    return this.#ready;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  setMode(mode: SessionGateMode): void {
    this.#mode = mode;
  }

  setExporting(active: boolean): void {
    this.#exporting = active;
  }

  markReady(): void {
    this.#disposed = false;
    this.#ready = true;
  }

  markDisposed(): void {
    this.#disposed = true;
    this.#ready = false;
    this.#exporting = false;
  }

  resetForReconnect(): void {
    this.#disposed = false;
    this.#ready = false;
    this.#exporting = false;
  }

  /** Whether `capability` is permitted in the current session phase. */
  can(capability: GateCapability): boolean {
    const phase = this.phase;
    if (phase === "booting" || phase === "exporting" || phase === "disposed") {
      return false;
    }
    if (capability === "edit") {
      return phase === "editing";
    }
    return true;
  }

  /**
   * Guard against mutations while a model export is in progress.
   * Preserves the exact `lifecycle` error code & message expected by hosts.
   */
  assertNotExporting(action: string): void {
    if (this.#exporting) {
      throw new SceneEditorError(
        SceneErrorCode.Lifecycle,
        `Cannot ${action} while a model export is in progress`,
      );
    }
  }

  /**
   * Strict capability assertion for imperative APIs that require a live session.
   */
  assert(capability: GateCapability, action: string): void {
    this.assertNotExporting(action);
    if (this.#disposed || !this.#ready) {
      throw new SceneEditorError(SceneErrorCode.Lifecycle, "Editor not initialized");
    }
    if (capability === "edit" && this.#mode === "viewer") {
      throw new SceneEditorError(
        SceneErrorCode.Lifecycle,
        `Cannot ${action} in viewer mode`,
      );
    }
  }
}
