import type { FrameCallback, FrameInfo } from "../../runtime/runtime-contract";

/**
 * Longest delta handed to a frame callback, seconds. A backgrounded tab hands
 * out one enormous timestamp jump on resume; clamping keeps a clip (and any
 * host animation) from teleporting forward by seconds.
 */
export const DEFAULT_MAX_DELTA = 0.1;

/**
 * Dirty-channel bitmask for on-demand frame coalescing (A3).
 * Multiple property mutations in the same tick OR their bits together and
 * flush in a single draw pass on the next animation frame.
 */
export const RenderDirty = {
  None: 0,
  Visual: 1 << 0,
  Transform: 1 << 1,
  Camera: 1 << 2,
  Bounds: 1 << 3,
  All: (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3),
} as const;

export type RenderDirtyMask = number;

export interface InvalidateOptions {
  /** Force an immediate synchronous draw instead of waiting for the next rAF. */
  sync?: boolean;
}

export interface FrameLoop {
  /** Run `callback` once per frame. The returned function unsubscribes. */
  subscribe(callback: FrameCallback): () => void;
  /**
   * Mark the rendered frame dirty. Coalesces multiple invalidations within the
   * same tick into one draw on the next animation frame; flushes synchronously
   * when `options.sync` is true or `requestAnimationFrame` is unavailable.
   */
  invalidate(mask?: RenderDirtyMask, options?: InvalidateOptions): void;
  /** Accumulated dirty bits awaiting the next draw. */
  readonly dirtyMask: RenderDirtyMask;
  /** Drive frames (idempotent). No-op when `requestAnimationFrame` is absent. */
  start(): void;
  /** Park the loop; a pending frame is cancelled, not lost. */
  stop(): void;
  readonly running: boolean;
  dispose(): void;
}

export interface FrameLoopOptions {
  /**
   * Engine work that must happen before the subscribers: step camera ease /
   * turntable, advance the mixers, sync instance matrices. Subscribers
   * therefore see the current pose, and `draw` runs last so their mutations
   * land in the same frame.
   */
  step?: (info: FrameInfo, now: number) => void;
  /** The single draw of the frame. */
  draw: (info: FrameInfo, dirtyMask: RenderDirtyMask) => void;
  /**
   * Post-draw hook evaluated before `shouldRun()` — used by damped camera
   * settling to inspect whether `OrbitControls.update()` moved during `draw`.
   */
  afterDraw?: () => void;
  /** Asked after every frame; `false` parks the loop instead of scheduling. */
  shouldRun: () => boolean;
  /** Injected in tests; defaults to the global `requestAnimationFrame`. */
  raf?: (callback: (now: number) => void) => number;
  caf?: (handle: number) => void;
  /** Defaults to {@link DEFAULT_MAX_DELTA}. */
  maxDelta?: number;
}

/**
 * The sole owner of `requestAnimationFrame` for the entire SDK (A3).
 *
 * Rendering is on demand by design:
 * - One-shot visual/transform/camera setters call `invalidate(mask)` which
 *   coalesces all same-tick changes into a single frame and parks immediately.
 * - Continuous motion (playing clips, host `onFrame` subscribers, camera ease /
 *   turntable / damping settle) keeps the loop alive via `shouldRun()` and
 *   parks the instant the last ticker goes idle.
 *
 * Three-free and clock-injectable on purpose: the clamp, dirty coalescing, and
 * ordering rules (`step` → subscribers → `draw` → `afterDraw`) are unit-tested
 * in node, where no DOM exists.
 */
export function createFrameLoop(options: FrameLoopOptions): FrameLoop {
  const maxDelta = options.maxDelta ?? DEFAULT_MAX_DELTA;
  const subscribers = new Set<FrameCallback>();
  let handle: number | null = null;
  let disposed = false;
  let dirtyMask: RenderDirtyMask = RenderDirty.None;
  /** Previous frame timestamp, ms; `-1` = no frame yet, so the first delta is 0. */
  let last = -1;
  let elapsed = 0;
  /**
   * True while a frame (or a synchronous invalidate flush) is running:
   * `step` → subscribers → `draw` → `afterDraw`. Re-entrant `invalidate()` /
   * `start()` calls must only mark bits or no-op; scheduling another rAF from
   * here would double-book the next frame and leak a handle `stop()` cannot see.
   */
  let inFrame = false;
  /** `stop()` called mid-frame: finish the current frame, then park. */
  let stopRequested = false;

  // Reused every frame: a fresh object at 60 Hz is a GC sawtooth for no gain.
  // Callbacks that retain it must copy the numbers out.
  const info: { delta: number; elapsed: number } = { delta: 0, elapsed: 0 };

  const requestFrame = (): ((callback: (now: number) => void) => number) | null => {
    if (options.raf) return options.raf;
    return typeof requestAnimationFrame === "function" ? requestAnimationFrame : null;
  };

  const cancelFrame = (id: number): void => {
    if (options.caf) {
      options.caf(id);
      return;
    }
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(id);
  };

  const start = (): void => {
    // `inFrame`: the frame that is running will schedule its own successor in
    // `finally` (camera-rig calls `onScheduleFrame` from inside `step`).
    if (disposed || handle !== null || inFrame) return;
    const raf = requestFrame();
    if (!raf) return;
    // Restart clean: a pause must not hand the next frame the paused span.
    last = -1;
    stopRequested = false;
    handle = raf(frame);
  };

  const flushSync = (): void => {
    const flushed = dirtyMask;
    dirtyMask = RenderDirty.None;
    inFrame = true;
    try {
      options.draw(info, flushed);
      options.afterDraw?.();
    } finally {
      inFrame = false;
    }
    // A draw that invalidated itself mid-flush asks for a follow-up frame
    // instead of recursing into a second draw.
    if (!disposed && !stopRequested && dirtyMask !== RenderDirty.None) start();
    stopRequested = false;
  };

  const frame = (now: number): void => {
    // Cleared first: `stop()` from inside a subscriber must not cancel a frame
    // that already ran (the handle would be stale).
    handle = null;
    if (disposed) return;

    const seconds = last < 0 ? 0 : Math.max(0, now - last) / 1000;
    last = now;
    info.delta = Math.min(seconds, maxDelta);
    info.elapsed += info.delta;

    const initialDirty = dirtyMask;
    dirtyMask = RenderDirty.None;
    inFrame = true;

    try {
      options.step?.(info, now);
      // Snapshot: a subscriber may unsubscribe itself or a later one mid-frame.
      if (subscribers.size > 0) {
        for (const callback of [...subscribers]) {
          if (!subscribers.has(callback)) continue;
          callback(info);
        }
      }
      const drawMask = initialDirty | dirtyMask;
      dirtyMask = RenderDirty.None;
      options.draw(info, drawMask);
      options.afterDraw?.();
    } finally {
      inFrame = false;
      const stoppedMidFrame = stopRequested;
      stopRequested = false;
      // A throwing subscriber costs one frame, not the loop: the next frame is
      // still scheduled, so a broken host callback cannot freeze the canvas.
      if (!disposed && !stoppedMidFrame && (dirtyMask !== RenderDirty.None || options.shouldRun())) {
        const raf = requestFrame();
        if (raf) handle = raf(frame);
      }
    }
  };

  return {
    subscribe(callback: FrameCallback): () => void {
      subscribers.add(callback);
      return () => {
        subscribers.delete(callback);
      };
    },
    invalidate(mask: RenderDirtyMask = RenderDirty.Visual, opts?: InvalidateOptions): void {
      if (disposed) return;
      dirtyMask |= mask;
      // Mid-frame callers (step, a host `onFrame` subscriber, draw, afterDraw)
      // get their bits folded into the draw that is already happening, or into
      // the post-frame scheduling. Scheduling a fresh rAF here would double-book
      // the next frame and overwrite the handle `finally` expects to own.
      if (inFrame) return;
      if (opts?.sync || !requestFrame()) {
        flushSync();
        return;
      }
      start();
    },
    get dirtyMask(): RenderDirtyMask {
      return dirtyMask;
    },
    start,
    stop(): void {
      if (inFrame) {
        // `handle` is null for the duration of the frame; let `finally` see
        // this and park instead of booking the next frame.
        stopRequested = true;
        return;
      }
      if (handle === null) return;
      cancelFrame(handle);
      handle = null;
    },
    get running(): boolean {
      return handle !== null || inFrame;
    },
    dispose(): void {
      disposed = true;
      dirtyMask = RenderDirty.None;
      subscribers.clear();
      if (handle !== null) {
        cancelFrame(handle);
        handle = null;
      }
    },
  };
}
