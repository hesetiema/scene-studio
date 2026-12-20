import type { SceneEditorElement } from "@scenio/scene-editor/element";
import { readDocumentView, setGridVisible } from "../../viewer/presets";
import type { DisplayMode, ViewerState, ViewerStore } from "../../viewer/viewer-state";
import { BasePanel } from "../panel";

export interface DisplayPanelOptions {
  el: SceneEditorElement;
  store: ViewerStore;
}

/**
 * Shading tabs, skeleton/explode/shadow previews (Q2 via ViewerStore) and the
 * persisted ground grid toggle (Q1 via `el.setViewState()`).
 */
export class DisplayPanel extends BasePanel {
  readonly #el: SceneEditorElement;
  readonly #store: ViewerStore;
  #unsubscribe: (() => void) | null = null;

  constructor(options: DisplayPanelOptions) {
    super();
    this.#el = options.el;
    this.#store = options.store;
  }

  mount(): void {
    document.querySelectorAll<HTMLElement>(".mode-tab[data-mode]").forEach((tab) => {
      this.listen(tab, "click", () => {
        const mode = tab.dataset.mode as DisplayMode | undefined;
        if (mode) this.#store.patch({ display: mode });
      });
    });

    const grid = document.querySelector<HTMLInputElement>("#toggle-grid");
    if (grid) {
      this.listen(grid, "change", () => setGridVisible(this.#el, grid.checked));
    }

    const skeleton = document.querySelector<HTMLInputElement>("#toggle-skeleton");
    if (skeleton) {
      this.listen(skeleton, "change", () => this.#store.patch({ skeleton: skeleton.checked }));
    }

    const slider = document.querySelector<HTMLInputElement>("#explode-slider");
    if (slider) {
      this.listen(slider, "input", () =>
        this.#store.patch({ explode: Number(slider.value) / 100 }),
      );
    }

    // Contact shadow: presentation-only (attributes, not document), so it lives
    // in the viewer store like exposure — one slider drag is one undo step.
    const shadow = document.querySelector<HTMLInputElement>("#shadow-slider");
    if (shadow) {
      this.listen(shadow, "input", () =>
        this.#store.patch({ shadowIntensity: Number(shadow.value) / 100 }),
      );
    }

    const shadowSoft = document.querySelector<HTMLInputElement>("#shadow-soft-slider");
    if (shadowSoft) {
      this.listen(shadowSoft, "input", () =>
        this.#store.patch({ shadowSoftness: Number(shadowSoft.value) / 100 }),
      );
    }

    this.listen(this.#el, "view-change", () => this.syncGrid());
    this.#unsubscribe = this.#store.subscribe((next) => this.sync(next));
    this.sync(this.#store.state);
  }

  syncGrid(): void {
    const grid = document.querySelector<HTMLInputElement>("#toggle-grid");
    if (grid) grid.checked = readDocumentView(this.#el)?.environment.gridVisible ?? true;
  }

  sync(state: ViewerState): void {
    document.querySelectorAll<HTMLElement>(".mode-tab[data-mode]").forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.mode === state.display);
    });

    this.syncGrid();

    const skeleton = document.querySelector<HTMLInputElement>("#toggle-skeleton");
    if (skeleton) skeleton.checked = state.skeleton;

    const slider = document.querySelector<HTMLInputElement>("#explode-slider");
    if (slider && document.activeElement !== slider) {
      slider.value = String(Math.round(state.explode * 100));
    }
    const label = document.querySelector<HTMLElement>("#explode-val");
    if (label) label.textContent = `${Math.round(state.explode * 100)}%`;

    const shadow = document.querySelector<HTMLInputElement>("#shadow-slider");
    if (shadow && document.activeElement !== shadow) {
      shadow.value = String(Math.round(state.shadowIntensity * 100));
    }
    const shadowLabel = document.querySelector<HTMLElement>("#shadow-val");
    if (shadowLabel) shadowLabel.textContent = `${Math.round(state.shadowIntensity * 100)}%`;

    const shadowSoft = document.querySelector<HTMLInputElement>("#shadow-soft-slider");
    if (shadowSoft && document.activeElement !== shadowSoft) {
      shadowSoft.value = String(Math.round(state.shadowSoftness * 100));
    }
    const softLabel = document.querySelector<HTMLElement>("#shadow-soft-val");
    if (softLabel) softLabel.textContent = `${Math.round(state.shadowSoftness * 100)}%`;
  }

  destroy(): void {
    super.destroy();
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }
}
