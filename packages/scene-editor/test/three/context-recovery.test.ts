// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { ThreeRuntime } from "../../src/three/three-runtime";
import { SceneErrorCode } from "../../src/core/events/errors";

function stubRenderer() {
  return {
    render: vi.fn(),
    setSize: vi.fn(),
    setPixelRatio: vi.fn(),
    dispose: vi.fn(),
    toneMapping: 0,
    toneMappingExposure: 1,
  };
}

describe("ThreeRuntime WebGL context lost / restored recovery", () => {
  it("pauses rendering on webglcontextlost, emits error, and restores cleanly on webglcontextrestored", () => {
    const canvas = document.createElement("canvas");
    const renderer = stubRenderer();
    const runtime = new ThreeRuntime({
      canvas,
      rendererFactory: () => renderer,
      enableControls: false,
    });

    const errors: Array<{ code: string; message: string }> = [];
    runtime.events.on("error", (err) => errors.push(err));

    // Force one baseline render and reset count.
    runtime.render();
    renderer.render.mockClear();

    const lostEvent = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lostEvent);

    expect(lostEvent.defaultPrevented).toBe(true);
    expect(runtime.contextLost).toBe(true);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe(SceneErrorCode.RenderInitFailed);

    // Draws are suppressed while the GPU context is lost — even explicit render().
    runtime.render();
    expect(renderer.render).not.toHaveBeenCalled();

    // Restoring the context clears the flag and triggers a fresh synchronous draw.
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(runtime.contextLost).toBe(false);
    expect(renderer.render).toHaveBeenCalledTimes(1);

    // Disposing removes the listeners so late events are ignored.
    runtime.flushDisposers();
    renderer.render.mockClear();
    const lateLost = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lateLost);
    expect(lateLost.defaultPrevented).toBe(false);
    expect(errors).toHaveLength(1);
  });

  it("coalesces multiple same-tick visual updates into a single animation frame", () => {
    const queue: Array<(now: number) => void> = [];
    const origRaf = globalThis.requestAnimationFrame;
    const origCaf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      queue.push(cb);
      return queue.length;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;

    try {
      const canvas = document.createElement("canvas");
      const renderer = stubRenderer();
      const runtime = new ThreeRuntime({
        canvas,
        rendererFactory: () => renderer,
        enableControls: false,
      });

      // Flush construction-time resize frame and clear counters.
      while (queue.length > 0) queue.shift()!(16);
      renderer.render.mockClear();

      // Five mutations in the same tick must coalesce into 1 scheduled rAF & 1 GPU draw.
      runtime.setToneMapping("aces");
      runtime.setExposure(1.4);
      runtime.setDisplayMode("wireframe");
      runtime.setExplode(0.3);
      runtime.setTransformSpace("local");

      expect(queue).toHaveLength(1);
      expect(renderer.render).not.toHaveBeenCalled();

      queue.shift()!(32);
      expect(renderer.render).toHaveBeenCalledTimes(1);
      // Idle again — loop parked itself with zero extra frames queued.
      expect(queue).toHaveLength(0);

      runtime.flushDisposers();
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCaf;
    }
  });
});
