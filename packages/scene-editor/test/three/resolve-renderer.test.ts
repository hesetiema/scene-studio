import { describe, expect, it } from "vitest";

import { SceneEditorError, SceneErrorCode } from "../../src/core/events/errors";
import type { RendererHandle } from "../../src/three/renderer-handle";
import {
  initRenderer,
  isThenable,
  resolveRenderer,
  resolveRendererSync,
} from "../../src/three/resolve-renderer";

/** A handle with nothing on it but the five required members. */
function stubRenderer(extra: Partial<RendererHandle> = {}): RendererHandle {
  return {
    render: () => {},
    setSize: () => {},
    setPixelRatio: () => {},
    dispose: () => {},
    ...extra,
  };
}

const canvas = undefined as unknown as HTMLCanvasElement;

describe("isThenable", () => {
  it("recognizes a promise and a bare promise-like", () => {
    expect(isThenable(Promise.resolve(stubRenderer()))).toBe(true);
    expect(isThenable({ then: () => {} })).toBe(true);
  });

  it("rejects a renderer handle and non-objects", () => {
    expect(isThenable(stubRenderer())).toBe(false);
    expect(isThenable(undefined)).toBe(false);
    expect(isThenable(null)).toBe(false);
  });
});

describe("resolveRenderer", () => {
  it("passes a synchronous factory result straight through", async () => {
    const renderer = stubRenderer();
    const resolved = await resolveRenderer(() => renderer, canvas);
    expect(resolved).toBe(renderer);
  });

  it("awaits an asynchronous factory", async () => {
    const renderer = stubRenderer();
    const resolved = await resolveRenderer(async () => renderer, canvas);
    expect(resolved).toBe(renderer);
  });

  it("awaits init() once, after the factory", async () => {
    const order: string[] = [];
    const renderer = stubRenderer({
      init: async () => {
        order.push("init");
      },
    });
    const resolved = await resolveRenderer(async () => {
      order.push("factory");
      return renderer;
    }, canvas);
    expect(resolved).toBe(renderer);
    expect(order).toEqual(["factory", "init"]);
  });

  it("does nothing when the handle has no init", async () => {
    const renderer = stubRenderer();
    await expect(initRenderer(renderer)).resolves.toBeUndefined();
  });

  it("propagates a factory rejection unchanged", async () => {
    const failure = new Error("no adapter");
    await expect(
      resolveRenderer(() => {
        throw failure;
      }, canvas),
    ).rejects.toBe(failure);
  });
});

describe("resolveRendererSync", () => {
  it("returns the synchronous handle", () => {
    const renderer = stubRenderer();
    expect(resolveRendererSync(() => renderer, canvas)).toBe(renderer);
  });

  it("names the async constructor when the factory returns a promise", () => {
    let thrown: unknown;
    try {
      resolveRendererSync(async () => stubRenderer(), canvas);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SceneEditorError);
    const error = thrown as SceneEditorError;
    expect(error.code).toBe(SceneErrorCode.RenderInitFailed);
    // The message has to tell the host what to do instead, not just that it failed.
    expect(error.message).toContain("ThreeRuntime.create");
  });
});
