// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SessionGate } from "../../src/element/session-gate";
import { SceneErrorCode } from "../../src/core/events/errors";
import { SceneEditorElement } from "../../src/element/scene-editor-element";
import { defineSceneEditor } from "../../src/element/register";
import { FakeRuntime } from "../../src/runtime/fake-runtime";
import { createEmptyDocument } from "../../src/core/document/create";

describe("SessionGate state machine", () => {
  it("transitions across booting, viewing, editing, exporting, and disposed phases", () => {
    const gate = new SessionGate();
    expect(gate.phase).toBe("booting");
    expect(gate.can("edit")).toBe(false);
    expect(gate.can("navigate")).toBe(false);

    gate.setMode("viewer");
    gate.markReady();
    expect(gate.phase).toBe("viewing");
    expect(gate.can("navigate")).toBe(true);
    expect(gate.can("preview")).toBe(true);
    expect(gate.can("edit")).toBe(false);
    expect(() => gate.assert("edit", "delete object")).toThrow(/viewer mode/i);

    gate.setMode("editor");
    expect(gate.phase).toBe("editing");
    expect(gate.can("edit")).toBe(true);
    expect(() => gate.assert("edit", "delete object")).not.toThrow();

    gate.setExporting(true);
    expect(gate.phase).toBe("exporting");
    expect(gate.can("edit")).toBe(false);
    expect(gate.can("navigate")).toBe(false);
    expect(() => gate.assertNotExporting("undo")).toThrow(/model export is in progress/i);
    try {
      gate.assert("load", "load a document");
      expect.unreachable("should throw");
    } catch (err) {
      expect((err as { code?: string }).code).toBe(SceneErrorCode.Lifecycle);
    }

    gate.setExporting(false);
    expect(gate.phase).toBe("editing");

    gate.markDisposed();
    expect(gate.phase).toBe("disposed");
    expect(gate.can("navigate")).toBe(false);

    gate.resetForReconnect();
    expect(gate.phase).toBe("booting");
    gate.markReady();
    expect(gate.phase).toBe("editing");
  });
});

const ORIGINAL_FACTORY = SceneEditorElement.runtimeFactory;

describe("<scene-editor> keyboard-shortcuts ownership switch", () => {
  beforeAll(() => {
    defineSceneEditor();
  });

  beforeEach(() => {
    document.body.innerHTML = "";
    SceneEditorElement.runtimeFactory = ORIGINAL_FACTORY;
  });

  afterEach(() => {
    SceneEditorElement.runtimeFactory = ORIGINAL_FACTORY;
  });

  it("disables element keydown handling when keyboard-shortcuts='none'", async () => {
    const fake = new FakeRuntime();
    SceneEditorElement.runtimeFactory = () => fake;
    const el = document.createElement("scene-editor") as SceneEditorElement;
    el.setAttribute("keyboard-shortcuts", "none");
    document.body.appendChild(el);
    await el.ready;
    await el.loadDocument(createEmptyDocument({ sceneId: "s" }));

    expect(el.keyboardShortcuts).toBe("none");
    expect(el.sessionPhase).toBe("editing");

    el.focus();
    const undoKey = new KeyboardEvent("keydown", {
      key: "z",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(undoKey);
    expect(undoKey.defaultPrevented).toBe(false);

    const orbitKey = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(orbitKey);
    expect(orbitKey.defaultPrevented).toBe(false);

    // Restoring to "auto" re-enables element key handling.
    el.keyboardShortcuts = "auto";
    expect(el.keyboardShortcuts).toBe("auto");
    const undoKey2 = new KeyboardEvent("keydown", {
      key: "z",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(undoKey2);
    expect(undoKey2.defaultPrevented).toBe(true);
  });
});
