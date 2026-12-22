import { describe, expect, it } from "vitest";
import {
  createFrameLoop,
  DEFAULT_MAX_DELTA,
  RenderDirty,
} from "../../src/three/viewer/frame-loop";

/**
 * The frame loop is the only place the renderer touches
 * `requestAnimationFrame`. Rendering is on demand, so this loop must (a) hand
 * out a clamped delta, (b) draw *after* the subscribers, and (c) park itself the
 * moment nothing wants a frame. All three are invisible in a real browser — a
 * frame too many just costs battery — so they are pinned here with an injected
 * clock instead (node has no rAF).
 */

interface ManualClock {
  raf: (callback: (now: number) => void) => number;
  caf: (handle: number) => void;
  /** Deliver one frame at `now` (ms) to every pending callback. */
  step(now: number): void;
  readonly pending: number;
}

function manualClock(): ManualClock {
  let next = 1;
  const queue = new Map<number, (now: number) => void>();
  return {
    raf(callback) {
      const id = next;
      next += 1;
      queue.set(id, callback);
      return id;
    },
    caf(handle) {
      queue.delete(handle);
    },
    step(now) {
      const due = [...queue.values()];
      queue.clear();
      for (const callback of due) callback(now);
    },
    get pending() {
      return queue.size;
    },
  };
}

function harness() {
  const clock = manualClock();
  const order: string[] = [];
  const frames: Array<{ delta: number; elapsed: number }> = [];
  let keepAlive = true;
  const loop = createFrameLoop({
    raf: clock.raf,
    caf: clock.caf,
    step: () => order.push("step"),
    draw: () => order.push("draw"),
    shouldRun: () => keepAlive,
  });
  return {
    clock,
    loop,
    order,
    frames,
    park: () => {
      keepAlive = false;
    },
  };
}

describe("frame loop", () => {
  it("stays parked until started, and start() is idempotent", () => {
    const { clock, loop } = harness();
    expect(loop.running).toBe(false);
    expect(clock.pending).toBe(0);

    loop.start();
    loop.start();
    expect(loop.running).toBe(true);
    expect(clock.pending).toBe(1);
  });

  it("reports a clamped delta and a monotonic elapsed clock", () => {
    const { clock, loop, frames } = harness();
    loop.subscribe((info) => frames.push({ ...info }));
    loop.start();

    clock.step(1_000); // first frame: no previous timestamp
    clock.step(1_016);
    clock.step(9_000); // backgrounded tab: 8s jump

    expect(frames[0]).toEqual({ delta: 0, elapsed: 0 });
    expect(frames[1]?.delta).toBeCloseTo(0.016, 6);
    expect(frames[2]?.delta).toBe(DEFAULT_MAX_DELTA);
    expect(frames[2]?.elapsed).toBeCloseTo(0.116, 6);
  });

  it("runs the engine step, then subscribers, then one draw", () => {
    const { clock, loop, order } = harness();
    loop.subscribe(() => order.push("user"));
    loop.start();
    clock.step(16);
    expect(order).toEqual(["step", "user", "draw"]);
  });

  it("parks itself when shouldRun() turns false", () => {
    const { clock, loop, park, order } = harness();
    loop.start();
    clock.step(16);
    expect(clock.pending).toBe(1);

    park();
    clock.step(32);
    expect(loop.running).toBe(false);
    expect(clock.pending).toBe(0);
    // The frame that flipped the predicate still drew; only the next one is gone.
    expect(order).toEqual(["step", "draw", "step", "draw"]);
  });

  it("resumes with a fresh clock instead of the paused span", () => {
    const { clock, loop, park, frames } = harness();
    loop.subscribe((info) => frames.push({ ...info }));
    loop.start();
    clock.step(1_000);
    park();
    clock.step(2_000);
    expect(loop.running).toBe(false);

    // Ten seconds later the host wants frames again; the first new frame must
    // not report the paused span (the clamp would hide it, the reset is the fix).
    loop.start();
    clock.step(12_000);
    expect(frames.at(-1)?.delta).toBe(0);
  });

  it("honours an unsubscribe that happens during a frame", () => {
    const { clock, loop } = harness();
    const seen: string[] = [];
    loop.subscribe(() => seen.push("first"));
    loop.subscribe(() => {
      seen.push("second");
      unsubscribeThird();
    });
    const unsubscribeThird = loop.subscribe(() => seen.push("third"));

    loop.start();
    clock.step(16);
    // `third` was unsubscribed before its turn in the same frame.
    expect(seen).toEqual(["first", "second"]);
  });

  it("cancels the pending frame on stop()", () => {
    const { clock, loop, order } = harness();
    loop.start();
    loop.stop();
    expect(loop.running).toBe(false);
    clock.step(16);
    expect(order).toEqual([]);
  });

  it("never schedules again after dispose()", () => {
    const { clock, loop, order } = harness();
    loop.subscribe(() => order.push("user"));
    loop.start();
    loop.dispose();
    clock.step(16);
    expect(order).toEqual([]);
    expect(clock.pending).toBe(0);
    loop.start();
    expect(loop.running).toBe(false);
  });

  it("costs one frame when a subscriber throws, not the loop", () => {
    const { clock, loop, order } = harness();
    let throws = true;
    loop.subscribe(() => {
      if (throws) {
        throws = false;
        throw new Error("host callback exploded");
      }
      order.push("user");
    });
    loop.start();

    expect(() => clock.step(16)).toThrow("host callback exploded");
    // The engine step already ran; only the draw was skipped, and the next
    // frame was still booked before the throw escaped.
    expect(order).toEqual(["step"]);
    expect(clock.pending).toBe(1);

    clock.step(32);
    // Both frames stepped; the first never drew, the second completed.
    expect(order).toEqual(["step", "step", "user", "draw"]);
  });

  it("reuses one info object across frames", () => {
    const { clock, loop } = harness();
    const first: unknown[] = [];
    const second: unknown[] = [];
    loop.subscribe((info) => first.push(info));
    loop.subscribe((info) => second.push(info));
    loop.start();
    clock.step(16);
    clock.step(32);
    expect(first[0]).toBe(first[1]);
    expect(first[0]).toBe(second[0]);
  });

  it("coalesces multiple invalidate() calls into a single rAF draw and parks cleanly", () => {
    const clock = manualClock();
    const masks: number[] = [];
    const order: string[] = [];
    const loop = createFrameLoop({
      raf: clock.raf,
      caf: clock.caf,
      step: () => order.push("step"),
      draw: (_info, mask) => {
        order.push("draw");
        masks.push(mask);
      },
      afterDraw: () => order.push("afterDraw"),
      shouldRun: () => false,
    });

    loop.invalidate(RenderDirty.Visual);
    loop.invalidate(RenderDirty.Transform);
    loop.invalidate(RenderDirty.Camera);

    expect(clock.pending).toBe(1);
    expect(loop.dirtyMask).toBe(RenderDirty.Visual | RenderDirty.Transform | RenderDirty.Camera);

    clock.step(16);
    expect(masks).toEqual([RenderDirty.Visual | RenderDirty.Transform | RenderDirty.Camera]);
    expect(order).toEqual(["step", "draw", "afterDraw"]);
    expect(loop.dirtyMask).toBe(RenderDirty.None);
    expect(loop.running).toBe(false);
    expect(clock.pending).toBe(0);
  });

  it("flushes synchronously on invalidate(..., { sync: true })", () => {
    const clock = manualClock();
    const masks: number[] = [];
    const loop = createFrameLoop({
      raf: clock.raf,
      caf: clock.caf,
      draw: (_info, mask) => masks.push(mask),
      shouldRun: () => false,
    });

    loop.invalidate(RenderDirty.All, { sync: true });
    expect(masks).toEqual([RenderDirty.All]);
    expect(clock.pending).toBe(0);
    expect(loop.dirtyMask).toBe(RenderDirty.None);
  });

  it("coalesces invalidate() from inside a frame into that frame, without double-scheduling rAF", () => {
    const clock = manualClock();
    const masks: number[] = [];
    let insideSubscriberDraws = -1;
    const loop = createFrameLoop({
      raf: clock.raf,
      caf: clock.caf,
      draw: (_info, mask) => masks.push(mask),
      shouldRun: () => true,
    });
    loop.subscribe(() => {
      loop.invalidate(RenderDirty.Visual, { sync: true });
      insideSubscriberDraws = masks.length;
    });

    loop.start();
    expect(clock.pending).toBe(1);

    clock.step(16);
    // `sync` inside a subscriber must not re-enter draw; bits ride along with
    // the in-flight draw, and exactly one rAF is booked for the next frame.
    expect(insideSubscriberDraws).toBe(0);
    expect(masks).toEqual([RenderDirty.Visual]);
    expect(clock.pending).toBe(1);

    clock.step(32);
    expect(masks).toEqual([RenderDirty.Visual, RenderDirty.Visual]);
    expect(clock.pending).toBe(1);
    loop.dispose();
  });

  it("start() called from step/subscriber (camera-rig scheduleFrame) does not book a second rAF", () => {
    const clock = manualClock();
    let restarts = 0;
    const loop = createFrameLoop({
      raf: clock.raf,
      caf: clock.caf,
      step: () => loop.start(),
      draw: () => {},
      shouldRun: () => true,
    });
    loop.subscribe(() => {
      restarts += 1;
      loop.start();
    });

    loop.start();
    clock.step(16);
    expect(restarts).toBe(1);
    expect(clock.pending).toBe(1);

    clock.step(32);
    expect(restarts).toBe(2);
    expect(clock.pending).toBe(1);
    loop.dispose();
  });

  it("queues exactly one follow-up frame when draw invalidates itself", () => {
    const clock = manualClock();
    let draws = 0;
    const loop = createFrameLoop({
      raf: clock.raf,
      caf: clock.caf,
      draw: () => {
        draws += 1;
        if (draws === 1) loop.invalidate(RenderDirty.Visual);
      },
      shouldRun: () => false,
    });

    loop.start();
    clock.step(16);
    expect(draws).toBe(1);
    expect(clock.pending).toBe(1);

    clock.step(32);
    expect(draws).toBe(2);
    expect(clock.pending).toBe(0);
  });

  it("parks when stop() is called from inside a subscriber", () => {
    const clock = manualClock();
    const order: string[] = [];
    const loop = createFrameLoop({
      raf: clock.raf,
      caf: clock.caf,
      step: () => order.push("step"),
      draw: () => order.push("draw"),
      shouldRun: () => true,
    });
    loop.subscribe(() => {
      order.push("user");
      expect(loop.running).toBe(true);
      loop.stop();
    });

    loop.start();
    clock.step(16);
    expect(order).toEqual(["step", "user", "draw"]);
    expect(clock.pending).toBe(0);
    expect(loop.running).toBe(false);
  });

  it("does not re-enter draw when a synchronous flush invalidates itself", () => {
    const clock = manualClock();
    let draws = 0;
    const loop = createFrameLoop({
      raf: clock.raf,
      caf: clock.caf,
      draw: () => {
        draws += 1;
        if (draws === 1) loop.invalidate(RenderDirty.Visual, { sync: true });
      },
      shouldRun: () => false,
    });

    loop.invalidate(RenderDirty.All, { sync: true });
    expect(draws).toBe(1);
    // The nested invalidation is honoured by one follow-up frame, not recursion.
    expect(clock.pending).toBe(1);
    clock.step(16);
    expect(draws).toBe(2);
    expect(clock.pending).toBe(0);
  });
});
