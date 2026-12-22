import { SceneEditorElement } from "./scene-editor-element";

/** Explicit registration (no top-level side effects, SSR-safe). Idempotent. */
export function defineSceneEditor(): void {
  if (typeof customElements === "undefined") return;
  if (customElements.get("scene-editor")) return;
  customElements.define("scene-editor", SceneEditorElement);
}
