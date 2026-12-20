import type { SceneEditorElement } from "@scenio/scene-editor/element";
import type {
  LightingPresetId,
  ToneMappingId,
  ViewerState,
  ViewerStore,
} from "../../viewer/viewer-state";
import {
  LIGHTING_PRESETS,
  applyIblIntensity,
  applyLightingPreset,
  detectLightingPreset,
  readPersistedView,
} from "../../viewer/presets";
import { BasePanel } from "../panel";

export interface LightingPanelOptions {
  el: SceneEditorElement;
  store: ViewerStore;
}

/**
 * 灯光：Q1 文档字段（预设、IBL 强度）直接读写 `<scene-editor>` 的 `view`，
 * Q2 预览覆盖（强度倍率、颜色覆盖、头灯跟随、曝光、色调映射）归属 `ViewerStore`（A8）。
 */
export class LightingPanel extends BasePanel {
  readonly #el: SceneEditorElement;
  readonly #store: ViewerStore;
  #unsubscribe: (() => void) | null = null;

  constructor(options: LightingPanelOptions) {
    super();
    this.#el = options.el;
    this.#store = options.store;
  }

  mount(): void {
    document.querySelectorAll<HTMLElement>(".light-preset-btn").forEach((button) => {
      this.listen(button, "click", () => {
        const preset = button.dataset.light as LightingPresetId | undefined;
        if (!preset) return;
        applyLightingPreset(this.#el, preset);
        this.#store.patch({
          ambientScale: 1,
          directionalScale: 1,
          ambientColor: null,
          directionalColor: null,
        });
      });
    });

    this.#bindScale("#ibl-scale", "#ibl-scale-val", (value) =>
      applyIblIntensity(this.#el, value / 100),
    );
    this.#bindScale("#ambient-scale", "#ambient-scale-val", (value) =>
      this.#store.patch({ ambientScale: value / 100 }),
    );
    this.#bindScale("#directional-scale", "#directional-scale-val", (value) =>
      this.#store.patch({ directionalScale: value / 100 }),
    );

    const exposure = document.querySelector<HTMLInputElement>("#exposure-slider");
    if (exposure) {
      this.listen(exposure, "input", () => {
        this.#store.patch({ exposure: Number(exposure.value) });
      });
    }

    const ambientColor = document.querySelector<HTMLInputElement>("#ambient-color");
    if (ambientColor) {
      this.listen(ambientColor, "input", () => {
        this.#store.patch({ ambientColor: ambientColor.value });
      });
    }

    const directionalColor = document.querySelector<HTMLInputElement>("#directional-color");
    if (directionalColor) {
      this.listen(directionalColor, "input", () => {
        this.#store.patch({ directionalColor: directionalColor.value });
      });
    }

    const follow = document.querySelector<HTMLInputElement>("#follow-camera");
    if (follow) {
      this.listen(follow, "change", () => {
        this.#store.patch({ followCamera: follow.checked });
      });
    }

    const toneMapping = document.querySelector<HTMLSelectElement>("#tone-mapping");
    if (toneMapping) {
      this.listen(toneMapping, "change", () => {
        this.#store.patch({ toneMapping: toneMapping.value as ToneMappingId });
      });
    }

    this.listen(this.#el, "view-change", () => this.sync(this.#store.state));
    this.#unsubscribe = this.#store.subscribe((next) => this.sync(next));
    this.sync(this.#store.state);
  }

  sync(state: ViewerState): void {
    const docView = readPersistedView(this.#el);
    const activePreset = detectLightingPreset(docView?.lights);
    const baseLights = docView?.lights ?? LIGHTING_PRESETS.studio;
    const iblIntensity = docView?.environment.iblIntensity ?? 1;

    document.querySelectorAll<HTMLElement>(".light-preset-btn").forEach((button) => {
      button.classList.toggle("active", button.dataset.light === activePreset);
    });

    const iblScale = document.querySelector<HTMLInputElement>("#ibl-scale");
    if (iblScale && document.activeElement !== iblScale) {
      iblScale.value = String(Math.round(iblIntensity * 100));
    }
    this.syncText("#ibl-scale-val", `${Math.round(iblIntensity * 100)}%`);

    const ambientScale = document.querySelector<HTMLInputElement>("#ambient-scale");
    if (ambientScale && document.activeElement !== ambientScale) {
      ambientScale.value = String(Math.round(state.ambientScale * 100));
    }
    this.syncText("#ambient-scale-val", `${Math.round(state.ambientScale * 100)}%`);

    const directionalScale = document.querySelector<HTMLInputElement>("#directional-scale");
    if (directionalScale && document.activeElement !== directionalScale) {
      directionalScale.value = String(Math.round(state.directionalScale * 100));
    }
    this.syncText("#directional-scale-val", `${Math.round(state.directionalScale * 100)}%`);

    const exposure = document.querySelector<HTMLInputElement>("#exposure-slider");
    if (exposure && document.activeElement !== exposure) {
      exposure.value = String(state.exposure);
    }
    this.syncText("#exposure-val", state.exposure.toFixed(2));

    const ambientColorValue = state.ambientColor ?? baseLights.ambient.color;
    const ambientColor = document.querySelector<HTMLInputElement>("#ambient-color");
    if (ambientColor && document.activeElement !== ambientColor) {
      ambientColor.value = ambientColorValue;
    }
    this.syncText("#ambient-color-hex", ambientColorValue.toUpperCase());

    const directionalColorValue = state.directionalColor ?? baseLights.directional.color;
    const directionalColor = document.querySelector<HTMLInputElement>("#directional-color");
    if (directionalColor && document.activeElement !== directionalColor) {
      directionalColor.value = directionalColorValue;
    }
    this.syncText("#directional-color-hex", directionalColorValue.toUpperCase());

    const follow = document.querySelector<HTMLInputElement>("#follow-camera");
    if (follow) follow.checked = state.followCamera;

    const toneMapping = document.querySelector<HTMLSelectElement>("#tone-mapping");
    if (toneMapping) toneMapping.value = state.toneMapping;
  }

  destroy(): void {
    super.destroy();
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  #bindScale(sliderId: string, valueId: string, onChange: (value: number) => void): void {
    const slider = document.querySelector<HTMLInputElement>(sliderId);
    if (!slider) return;
    this.listen(slider, "input", () => {
      const value = Number(slider.value);
      this.syncText(valueId, `${Math.round(value)}%`);
      onChange(value);
    });
  }
}
