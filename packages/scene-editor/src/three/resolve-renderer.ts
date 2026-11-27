import { SceneEditorError, SceneErrorCode } from "../core/events/errors";
import type { RendererHandle } from "./renderer-handle";

/**
 * Build the GPU handle. Synchronous for the default WebGL path, asynchronous
 * when a host hands in a renderer that needs `await` before its first frame —
 * `WebGPURenderer` is exactly that (`await renderer.init()`).
 */
export type RendererFactory = (
  canvas: HTMLCanvasElement,
) => RendererHandle | Promise<RendererHandle>;

/** A `PromiseLike` check that also catches cross-realm promises. */
export function isThenable(value: unknown): value is PromiseLike<RendererHandle> {
  return typeof (value as { then?: unknown } | null | undefined)?.then === "function";
}

/**
 * Finish asynchronous initialization. Optional and idempotent: a real
 * `WebGLRenderer` has no `init`, and a host that already awaited
 * `WebGPURenderer.init()` pays one resolved promise instead of a second device.
 */
export async function initRenderer(renderer: RendererHandle): Promise<void> {
  if (typeof renderer.init === "function") {
    await renderer.init();
  }
}

/**
 * Await the factory (when needed) and finish any asynchronous initialization.
 * Used by `ThreeRuntime.create()`.
 */
export async function resolveRenderer(
  factory: RendererFactory,
  canvas: HTMLCanvasElement,
): Promise<RendererHandle> {
  const pending = factory(canvas);
  const renderer = isThenable(pending) ? await pending : pending;
  await initRenderer(renderer);
  return renderer;
}

/**
 * The synchronous path used by `new ThreeRuntime(options)`: a factory that
 * returns a promise cannot be awaited from a constructor, so say what to call
 * instead of rendering a half-built scene.
 */
export function resolveRendererSync(
  factory: RendererFactory,
  canvas: HTMLCanvasElement,
): RendererHandle {
  const handle = factory(canvas);
  if (isThenable(handle)) {
    throw new SceneEditorError(
      SceneErrorCode.RenderInitFailed,
      "rendererFactory returned a Promise; construct the runtime with `await ThreeRuntime.create(options)` instead",
    );
  }
  return handle;
}
