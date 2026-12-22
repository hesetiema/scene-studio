import type {
  DisplayModeId,
  LightingPresetId as SdkLightingPresetId,
} from "@scenio/scene-editor";

/**
 * Pure Q2 presentation + Q4 transient playback state for the Studio host (A8).
 *
 * Q1 persisted document fields (`background`, `grid`, `iblIntensity`, `lighting`,
 * `camera`) are NOT mirrored here — the `SceneDocument` inside `<scene-editor>`
 * is their single source of truth, and panels read/write them directly through
 * `el.getViewState()` / `el.setViewState()` (`presets.ts`).
 *
 * Undo/redo is no longer duplicated inside this store either: mutations emit a
 * `ViewerMutationMeta` tag so {@link HistoryCoordinator}'s single
 * `UnifiedHistoryTimeline` records reversible Q2 changes in exact order alongside
 * document commands and view changes.
 */

/** SDK's `display-mode` ids, re-exported so panels keep one spelling. */
export type DisplayMode = DisplayModeId;
export type LightingPresetId = SdkLightingPresetId;
export type ToneMappingId = "none" | "linear" | "aces";

export interface AnimationSelection {
  /** `${objectId}#${index}`, or null when the asset has no clips. */
  clipId: string | null;
  playing: boolean;
  speed: number;
}

export interface ViewerState {
  // --- Q2 Presentation State (preview-only, never persisted to document) ----
  display: DisplayMode;
  /** Component explode factor (0..1) — a preview, applied via `setExplode`. */
  explode: number;
  skeleton: boolean;
  /** 环境光强度倍率，1 = 文档灯光原值（UI 显示为百分比）。 */
  ambientScale: number;
  /** 主光强度倍率，1 = 文档灯光原值。 */
  directionalScale: number;
  /** 环境光颜色覆盖；null 表示跟随文档灯光颜色。 */
  ambientColor: string | null;
  /** 主光颜色覆盖；null 表示跟随文档灯光颜色。 */
  directionalColor: string | null;
  /** 主光跟随观察视角（相当于头灯），只影响观看。 */
  followCamera: boolean;
  exposure: number;
  toneMapping: ToneMappingId;
  /** 接触阴影强度 0..1（0 = 关闭，不写文档、不改基线外观）。 */
  shadowIntensity: number;
  /** 接触阴影柔和度 0..1。 */
  shadowSoftness: number;

  // --- Q4 Transient Playback State (never persisted, excluded from undo) ----
  autoRotate: boolean;
  animation: AnimationSelection;
}

export type ViewerStatePatch = Omit<Partial<ViewerState>, "animation"> & {
  animation?: Partial<AnimationSelection>;
};

export type ViewerMutationSource = "patch" | "history" | "reset";

export interface ViewerMutationMeta {
  readonly source: ViewerMutationSource;
  /** Keys explicitly changed by this update (used as history merge keys). */
  readonly keys: readonly string[];
}

export type ViewerStoreListener = (
  next: ViewerState,
  prev: ViewerState,
  meta: ViewerMutationMeta,
) => void;

/** Q4 transient playback keys excluded from undo history. */
export const TRANSIENT_VIEWER_KEYS: ReadonlySet<string> = new Set(["animation", "autoRotate"]);

export const DEFAULT_VIEWER_STATE: ViewerState = {
  display: "studio",
  explode: 0,
  skeleton: false,
  ambientScale: 1,
  directionalScale: 1,
  ambientColor: null,
  directionalColor: null,
  followCamera: false,
  exposure: 1,
  toneMapping: "none",
  // 默认关闭：与 0.7.0 的画面一致（视觉基线依赖这一点），打开后才有贴地暗部。
  shadowIntensity: 0,
  shadowSoftness: 0.5,
  autoRotate: false,
  animation: { clipId: null, playing: false, speed: 1 },
};

export interface ViewerStore {
  readonly state: ViewerState;
  /** Merge a Q2/Q4 patch (recorded on the unified history timeline for non-transient keys). */
  patch(patch: ViewerStatePatch): void;
  /** Restore a full snapshot during undo/redo without recording a new history entry. */
  applyFromHistory(target: ViewerState): void;
  /** Reset load-scoped Q2/Q4 fields (`explode`, `animation`) when a new document loads. */
  resetOnDocumentLoad(partial: ViewerStatePatch): void;
  subscribe(listener: ViewerStoreListener): () => void;
}

export function createViewerStore(initial: ViewerState = DEFAULT_VIEWER_STATE): ViewerStore {
  const state: ViewerState = {
    ...initial,
    animation: { ...initial.animation },
  };

  const read = (): ViewerState =>
    Object.freeze({
      ...state,
      animation: Object.freeze({ ...state.animation }),
    });
  const listeners = new Set<ViewerStoreListener>();

  const emit = (prev: ViewerState, meta: ViewerMutationMeta): void => {
    const next = read();
    for (const listener of listeners) listener(next, prev, meta);
  };

  const assignPatch = (patch: ViewerStatePatch): void => {
    const { animation, ...rest } = patch;
    Object.assign(state, rest);
    if (animation) state.animation = { ...state.animation, ...animation };
  };

  return {
    get state(): ViewerState {
      return read();
    },
    patch(patch: ViewerStatePatch): void {
      const prev = read();
      assignPatch(patch);
      emit(prev, { source: "patch", keys: Object.keys(patch) });
    },
    applyFromHistory(target: ViewerState): void {
      const prev = read();
      Object.assign(state, target);
      state.animation = { ...target.animation };
      emit(prev, { source: "history", keys: Object.keys(target) });
    },
    resetOnDocumentLoad(partial: ViewerStatePatch): void {
      const prev = read();
      assignPatch(partial);
      emit(prev, { source: "reset", keys: Object.keys(partial) });
    },
    subscribe(listener: ViewerStoreListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
