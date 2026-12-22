import { describe, expect, it } from "vitest";
import { defineSceneEditor, SceneEditorElement } from "../../src/element-entry";

describe("@scenio/scene-editor/element SSR safety", () => {
  it("evaluates module and runs defineSceneEditor() safely without HTMLElement or customElements", () => {
    expect(typeof HTMLElement).toBe("undefined");
    expect(typeof customElements).toBe("undefined");
    expect(typeof SceneEditorElement).toBe("function");
    expect(() => defineSceneEditor()).not.toThrow();
  });
});
