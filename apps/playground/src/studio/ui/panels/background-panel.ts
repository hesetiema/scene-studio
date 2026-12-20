import type { SceneEditorElement } from "@scenio/scene-editor/element";
import { applyBackdrop, DEFAULT_BACKDROP, readDocumentView } from "../../viewer/presets";
import { BasePanel } from "../panel";

export interface BackgroundPanelOptions {
  el: SceneEditorElement;
}

/** 与面板里的预设按钮一一对应；其余色值走自定义取色器。 */
const PRESET_BACKGROUNDS: readonly string[] = ["#0c0e12", "#050608", "#0a1526"];

/**
 * 视口背景（Q1 文档态）：直接读/写 `<scene-editor>` 的 `view.environment.background`，
 * 不在 `ViewerStore` 中维护影子副本（A8）。
 */
export class BackgroundPanel extends BasePanel {
  readonly #el: SceneEditorElement;

  constructor(options: BackgroundPanelOptions) {
    super();
    this.#el = options.el;
  }

  mount(): void {
    document.querySelectorAll<HTMLElement>(".bg-preset-btn").forEach((button) => {
      this.listen(button, "click", () => {
        const hex = button.dataset.bg;
        if (hex) applyBackdrop(this.#el, hex);
      });
    });

    const custom = document.querySelector<HTMLInputElement>("#bg-custom");
    if (custom) {
      this.listen(custom, "input", () => applyBackdrop(this.#el, custom.value));
    }

    this.listen(this.#el, "view-change", () => this.sync());
    this.sync();
  }

  sync(): void {
    const background = readDocumentView(this.#el)?.environment.background ?? DEFAULT_BACKDROP;
    document.querySelectorAll<HTMLElement>(".bg-preset-btn").forEach((button) => {
      button.classList.toggle("active", button.dataset.bg === background);
    });

    const isPreset = PRESET_BACKGROUNDS.includes(background);
    document.querySelector("#bg-custom-chip")?.classList.toggle("active", !isPreset);

    const custom = document.querySelector<HTMLInputElement>("#bg-custom");
    if (custom && document.activeElement !== custom) custom.value = background;

    this.syncText("#bg-hex", background.toUpperCase());
  }
}
