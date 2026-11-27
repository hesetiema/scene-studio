// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { ThreeRuntime } from "../../src/three/three-runtime";

describe("ThreeRuntime.flushDisposers", () => {
  it("is idempotent and disposes renderer only once", () => {
    const renderer = {
      render: vi.fn(),
      setSize: vi.fn(),
      setPixelRatio: vi.fn(),
      dispose: vi.fn(),
    };
    const runtime = new ThreeRuntime({
      canvas: document.createElement("canvas"),
      rendererFactory: () => renderer,
      enableControls: false,
      interactive: false,
    });

    runtime.flushDisposers();
    runtime.flushDisposers();

    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(runtime.scene.children).toHaveLength(0);
  });
});
