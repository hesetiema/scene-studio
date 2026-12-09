import type { FrameCallback, FrameInfo } from "../../runtime/runtime-contract";

/**
 * Longest delta handed to a frame callback, seconds. A backgrounded tab hands
 * out one enormous timestamp jump on resume; clamping keeps a clip (and any
 * host animation) from teleporting forward by seconds.
 */
export const DEFAULT_MAX_DELTA = 0.1;

export interface FrameLoop {
  /** Run `callback` once per frame. The returned function unsubscribes. */
  subscribe(callback: FrameCallback): () => void;
  /** Drive frames (idempotent). No-op when `requestAnimationFrame` is absent. */
  start(): void;
  /** Park the loop; a pending frame is cancelled, not lost. */
  stop(): void;
  readonly running: boolean;
  dispose(): void;
}

export interface FrameLoopOptions {
  /**
   * Engine work that must happen before the subscribers: advance the mixers,
   * sync instance matrices. Subscribers therefore see the current pose, and
   * `draw` runs last so their mutations land in the same frame.
   */
  step?: (info: FrameInfo) => void;
  /** The single draw of the frame. */
  draw: (info: FrameInfo) => void;
  /** Asked after every frame; `false` parks the loop instead of scheduling. */
  shouldRun: () => boolean;
  /** Injected in tests; defaults to the global `requestAnimationFrame`. */
  raf?: (callback: (now: number) => void) => number;
  caf?: (handle: number) => void;
  /** Defaults to {@link DEFAULT_MAX_DELTA}. */
  maxDelta?: number;
}

/**
 * The only owner of `requestAnimationFrame` for the render loop.
 *
 * Rendering is on demand by design (a setter draws one frame and the loop stays
 * parked), so a real loop exists for exactly two reasons: a playing clip, and a
 * host `onFrame` subscriber. Keeping both on one loop is what makes "the last
 * unsubscribe parks the loop" testable as a property rather than per call site.
 *
 * Three-free and clock-injectable on purpose: the clamp and the ordering rules
 * (`step` → subscribers → `draw`) are unit-tested in node, where no DOM exists.
 */
export function createFrameLoop(options: FrameLoopOptions): FrameLoop {
  const maxDelta = options.maxDelta ?? DEFAULT_MAX_DELTA;
  const subscribers = new Set<FrameCallback>();
  let handle: number | null = null;
  let disposed = false;
  /** Previous frame timestamp, ms; `-1` = no frame yet, so the first delta is 0. */
  let last = -1;
  let elapsed = 0;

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

  const frame = (now: number): void => {
    // Cleared first: `stop()` from inside a subscriber must not cancel a frame
    // that already ran (the handle would be stale).
    handle = null;
    if (disposed) return;

    const seconds = last < 0 ? 0 : Math.max(0, now - last) / 1000;
    last = now;
    info.delta = Math.min(seconds, maxDelta);
    info.elapsed += info.delta;

    try {
      options.step?.(info);
      // Snapshot: a subscriber may unsubscribe itself or a later one mid-frame.
      if (subscribers.size > 0) {
        for (const callback of [...subscribers]) {
          if (!subscribers.has(callback)) continue;
          callback(info);
        }
      }
      options.draw(info);
    } finally {
      // A throwing subscriber costs one frame, not the loop: the next frame is
      // still scheduled, so a broken host callback cannot freeze the canvas.
      if (!disposed && options.shouldRun()) {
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
    start(): void {
      if (disposed || handle !== null) return;
      const raf = requestFrame();
      if (!raf) return;
      // Restart clean: a pause must not hand the next frame the paused span.
      last = -1;
      handle = raf(frame);
    },
    stop(): void {
      if (handle === null) return;
      cancelFrame(handle);
      handle = null;
    },
    get running(): boolean {
      return handle !== null;
    },
    dispose(): void {
      disposed = true;
      subscribers.clear();
      if (handle !== null) {
        cancelFrame(handle);
        handle = null;
      }
    },
  };
}
