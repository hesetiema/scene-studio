import type { SceneEditorElement } from "@scenio/scene-editor/element";
import type { ThreeRuntime } from "@scenio/scene-editor/three";
import type { CameraController } from "../camera/camera-controller";
import type { HistoryCoordinator } from "../viewer/history-coordinator";
import type { ViewerController } from "../viewer/viewer-controller";
import type { DisplayMode, ViewerStore } from "../viewer/viewer-state";
import { bindHotkeys } from "../interaction/hotkeys";
import { DropZone } from "./drop-zone";
import type { HUDController } from "./hud-controller";
import { ModeSwitch } from "./mode-switch";
import { MaterialController } from "./material-controller";
import { AnimationPanel } from "./panels/animation-panel";
import { BackgroundPanel } from "./panels/background-panel";
import { CameraPanel } from "./panels/camera-panel";
import { ChromePanel } from "./panels/chrome-panel";
import { DisplayPanel } from "./panels/display-panel";
import { DocumentPanel } from "./panels/document-panel";
import { LightingPanel } from "./panels/lighting-panel";
import { MaterialPanel } from "./panels/material-panel";
import { ModelPanel } from "./panels/model-panel";
import { ObjectPanel } from "./panels/object-panel";
import { VariantPanel } from "./panels/variant-panel";
import { TransformPanel } from "./panels/transform-panel";
import type { Panel } from "./panel";

export interface StudioShellOptions {
  el: SceneEditorElement;
  getRuntime: () => ThreeRuntime | null;
  hud: HUDController;
  camera: CameraController;
  store: ViewerStore;
  viewer: ViewerController;
  /** 统一撤销/重做（面板设置 + 文档命令）。 */
  history: HistoryCoordinator;
  /** Load a built-in preset by `<select>` value. */
  loadPreset: (value: string) => Promise<void>;
  /** Load a local file / remote URL. */
  loadCustom: (source: string | File) => Promise<void>;
  /** Load a multi-file glTF bundle (glTF + buffers + textures). */
  loadFiles: (files: File[]) => Promise<void>;
  /** 演练 `applyRemote`：模拟另一个客户端提交了新修订。 */
  simulateRemote: () => Promise<void>;
}

const MODE_BY_SHORTCUT: Record<string, DisplayMode> = {
  "1": "studio",
  "2": "xray",
  "3": "wireframe",
  "4": "normal",
  "5": "clay",
};

/** Top-bar, panel, and conflict-bar controls locked while an export is in flight. */
const EXPORT_LOCKED_QUERY = [
  "#control-panel .panel-scroll button",
  "#control-panel .panel-scroll input",
  "#control-panel .panel-scroll select",
  "#btn-undo",
  "#btn-redo",
  "#btn-home",
  "#model-select",
  "#btn-upload",
  "#btn-url",
  "#btn-save",
  "#mode-viewer",
  "#mode-editor",
  "#conflict-bar button",
].join(", ");

/**
 * Composition root for the host chrome.
 *
 * Each panel owns one concern and talks to the viewer store, not to Three
 * (reference: three-gltf-viewer's `Viewer#addGUI` folders). `main.ts` keeps
 * host concerns — runtime factory, save/conflict store, boot sequence.
 */
export class StudioShell {
  /** 查看 / 编辑模式开关（宿主侧唯一真相，写入 `el.mode`）。 */
  readonly modeSwitch: ModeSwitch;
  readonly material: MaterialController;
  readonly model: ModelPanel;
  readonly transform: TransformPanel;
  readonly cameraPanel: CameraPanel;
  readonly background: BackgroundPanel;
  readonly display: DisplayPanel;
  readonly lighting: LightingPanel;
  readonly materialPanel: MaterialPanel;
  readonly objectPanel: ObjectPanel;
  readonly variantPanel: VariantPanel;
  readonly animation: AnimationPanel;
  readonly document: DocumentPanel;
  readonly chrome: ChromePanel;

  readonly #options: StudioShellOptions;
  readonly #panels: Panel[];
  readonly #dropZone: DropZone;
  readonly #disposers: Array<() => void> = [];
  #exporting = false;
  readonly #preExportDisabled = new Map<
    HTMLButtonElement | HTMLInputElement | HTMLSelectElement,
    boolean
  >();

  constructor(options: StudioShellOptions) {
    this.#options = options;
    this.modeSwitch = new ModeSwitch({ el: options.el, hud: options.hud });
    this.model = new ModelPanel({
      loadPreset: options.loadPreset,
      loadCustom: options.loadCustom,
      loadFiles: options.loadFiles,
    });

    this.transform = new TransformPanel({
      el: options.el,
      getRuntime: options.getRuntime,
    });

    this.cameraPanel = new CameraPanel({
      camera: options.camera,
      hud: options.hud,
      store: options.store,
      el: options.el,
    });

    this.background = new BackgroundPanel({ el: options.el });
    this.display = new DisplayPanel({ el: options.el, store: options.store });
    this.lighting = new LightingPanel({ el: options.el, store: options.store });

    this.material = new MaterialController(options.el, options.getRuntime);
    this.materialPanel = new MaterialPanel({
      el: options.el,
      material: this.material,
    });

    this.objectPanel = new ObjectPanel({
      el: options.el,
      hud: options.hud,
      camera: options.camera,
    });

    this.variantPanel = new VariantPanel({ el: options.el });

    this.animation = new AnimationPanel({
      store: options.store,
      viewer: options.viewer,
      getRuntime: options.getRuntime,
    });

    this.document = new DocumentPanel({
      el: options.el,
      hud: options.hud,
      history: options.history,
      simulateRemote: options.simulateRemote,
      onExportStateChange: (exporting) => this.setExporting(exporting),
    });

    this.chrome = new ChromePanel();

    this.#panels = [
      this.modeSwitch,
      this.model,
      this.transform,
      this.cameraPanel,
      this.background,
      this.display,
      this.lighting,
      this.materialPanel,
      this.objectPanel,
      this.variantPanel,
      this.animation,
      this.document,
      this.chrome,
    ];

    this.#dropZone = new DropZone({
      onFiles: (files) =>
        files.length === 1
          ? options.loadCustom(files[0]!)
          : options.loadFiles(files),
    });
  }

  mount(): void {
    for (const panel of this.#panels) panel.mount();
    this.#dropZone.mount();
    this.#bindKeys();

    this.#options.hud.startFpsCounter();
    this.cameraPanel.syncTurntable(this.#options.store.state.autoRotate);
  }

  /** Re-sync the viewer after `loadDocument()` — clips, presets, shading/explode state. */
  onDocumentLoaded(): void {
    this.material.reset();
    this.#options.camera.invalidateBounds();
    this.#options.viewer.syncFromDocument();
    this.animation.refresh();
    this.materialPanel.refreshHint();
    this.objectPanel.refresh();
    this.variantPanel.refresh();
    this.background.sync();
    this.lighting.sync(this.#options.store.state);
    this.display.sync(this.#options.store.state);
    this.cameraPanel.syncTurntable(this.#options.store.state.autoRotate);
    // 新文档的 FOV 来自 view.camera；载入后的自动取景也不是任何一个预设。
    this.cameraPanel.syncAfterLoad();
  }

  /** True while a model export is in flight. */
  get exporting(): boolean {
    return this.#exporting;
  }

  /** Lock/unlock all viewport, panel, and scene-switching controls during export. */
  setExporting(exporting: boolean): void {
    if (this.#exporting === exporting) return;
    this.#exporting = exporting;
    if (exporting) document.body.dataset.exporting = "true";
    else delete document.body.dataset.exporting;

    this.#dropZone.setDisabled(exporting);

    if (exporting) {
      // Prevent a pending camera-flight settle timer from calling `setViewState` mid-export.
      this.#options.camera.cancelPending();
      this.#preExportDisabled.clear();
      document
        .querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(
          EXPORT_LOCKED_QUERY,
        )
        .forEach((control) => {
          this.#preExportDisabled.set(control, control.disabled);
          control.disabled = true;
        });
      return;
    }

    for (const [control, wasDisabled] of this.#preExportDisabled) {
      control.disabled = wasDisabled;
    }
    this.#preExportDisabled.clear();
    // Re-sync selection/asset/animation-driven disabled states after unlock.
    this.objectPanel.refresh();
    this.variantPanel.refresh();
    this.animation.sync(this.#options.store.state);
  }

  /** Reflect the loaded preset in the model `<select>` (custom files keep the last option). */
  selectModelOption(value: string | null): void {
    this.model.selectModelOption(value);
  }

  destroy(): void {
    for (const dispose of this.#disposers.splice(0)) dispose();
    this.#dropZone.destroy();
    this.#options.camera.destroy();
    for (const panel of this.#panels) panel.destroy();
    this.#options.hud.destroy();
  }

  #bindKeys(): void {
    const { store, camera, hud } = this.#options;

    const off = bindHotkeys({
      ...Object.fromEntries(
        Object.entries(MODE_BY_SHORTCUT).map(([key, mode]) => [
          key,
          () => this.#whenIdle(() => store.patch({ display: mode })),
        ]),
      ),
      // 变换工具只在编辑态有意义；查看态下控制面板整个是隐藏的。
      g: () => this.#whenEditing(() => this.transform.setMode("translate")),
      r: () => this.#whenEditing(() => this.transform.setMode("rotate")),
      s: () => this.#whenEditing(() => this.transform.setMode("scale")),
      f: () => this.#whenIdle(() => camera.frameScene(true)),
      h: () =>
        this.#whenIdle(() => {
          camera.resetCamera(true);
          hud.showToast("相机已复位 [H]");
        }),
      "7": () => this.#whenIdle(() => this.cameraPanel.setPreset("top")),
      space: () => this.#whenIdle(() => store.patch({ autoRotate: !store.state.autoRotate })),
      p: () => this.#whenIdle(() => this.animation.togglePlay()),
    });
    this.#disposers.push(off);
  }

  #whenIdle(run: () => void): void {
    if (!this.#exporting) run();
  }

  #whenEditing(run: () => void): void {
    if (this.modeSwitch.mode === "editor" && !this.#exporting) run();
  }
}
