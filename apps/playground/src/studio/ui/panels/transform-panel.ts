import type {
  SceneEditorElement,
  TransformSnap,
  TransformSpace,
} from "@scenio/scene-editor/element";
import type { ThreeRuntime, TransformMode } from "@scenio/scene-editor/three";
import { BasePanel } from "../panel";

const GIZMO_BUTTONS: Record<TransformMode, string> = {
  translate: "#gizmo-t",
  rotate: "#gizmo-r",
  scale: "#gizmo-s",
};

const SPACE_BUTTONS: Record<TransformSpace, string> = {
  world: "#gizmo-space-world",
  local: "#gizmo-space-local",
};

type SnapPreset = "off" | "fine" | "medium" | "coarse";

const SNAP_BUTTONS: Record<SnapPreset, string> = {
  off: "#gizmo-snap-off",
  fine: "#gizmo-snap-fine",
  medium: "#gizmo-snap-medium",
  coarse: "#gizmo-snap-coarse",
};

const SNAP_PRESETS: Record<SnapPreset, TransformSnap | null> = {
  off: null,
  fine: { translation: 0.25, rotation: Math.PI / 12, scale: 0.1 },
  medium: { translation: 0.5, rotation: Math.PI / 12, scale: 0.25 },
  coarse: { translation: 1, rotation: Math.PI / 4, scale: 0.5 },
};

export interface TransformPanelOptions {
  el: SceneEditorElement;
  getRuntime: () => ThreeRuntime | null;
}

/** Gizmo tool, coordinate space, and snap switcher. */
export class TransformPanel extends BasePanel {
  readonly #options: TransformPanelOptions;

  constructor(options: TransformPanelOptions) {
    super();
    this.#options = options;
  }

  mount(): void {
    this.click("#gizmo-t", () => this.setMode("translate"));
    this.click("#gizmo-r", () => this.setMode("rotate"));
    this.click("#gizmo-s", () => this.setMode("scale"));
    this.click("#gizmo-none", () => this.setMode("none"));

    this.click("#gizmo-space-world", () => this.setSpace("world"));
    this.click("#gizmo-space-local", () => this.setSpace("local"));

    this.click("#gizmo-snap-off", () => this.setSnapPreset("off"));
    this.click("#gizmo-snap-fine", () => this.setSnapPreset("fine"));
    this.click("#gizmo-snap-medium", () => this.setSnapPreset("medium"));
    this.click("#gizmo-snap-coarse", () => this.setSnapPreset("coarse"));
  }

  setMode(mode: TransformMode | "none"): void {
    if (this.#options.el.exporting) return;
    if (mode === "none") {
      this.#options.el.clearSelection();
    } else {
      this.#options.getRuntime()?.setTransformMode(mode);
    }

    for (const selector of [...Object.values(GIZMO_BUTTONS), "#gizmo-none"]) {
      this.syncActive(selector, false);
    }
    this.syncActive(mode === "none" ? "#gizmo-none" : GIZMO_BUTTONS[mode], true);
  }

  setSpace(space: TransformSpace): void {
    if (this.#options.el.exporting) return;
    this.#options.el.setTransformSpace(space);
    for (const selector of Object.values(SPACE_BUTTONS)) {
      this.syncActive(selector, false);
    }
    this.syncActive(SPACE_BUTTONS[space], true);
  }

  setSnapPreset(preset: SnapPreset): void {
    if (this.#options.el.exporting) return;
    this.#options.el.setTransformSnap(SNAP_PRESETS[preset]);
    for (const selector of Object.values(SNAP_BUTTONS)) {
      this.syncActive(selector, false);
    }
    this.syncActive(SNAP_BUTTONS[preset], true);
  }
}
