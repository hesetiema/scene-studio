import type { ViewState } from "@scenio/scene-editor";
import type { SceneEditorElement } from "@scenio/scene-editor/element";
import {
  TRANSIENT_VIEWER_KEYS,
  type ViewerMutationMeta,
  type ViewerState,
  type ViewerStore,
} from "./viewer-state";
import {
  UnifiedHistoryTimeline,
  type HistoryScope,
  type HistoryTransaction,
} from "./history-timeline";

interface HistoryChangeDetail {
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
  lastCommand?: string;
}

interface ViewChangeDetail {
  view: ViewState;
  /** `load` = 换了文档；`interaction` = 手势结束；`api` = 宿主/面板写入。 */
  source: "interaction" | "api" | "load";
}

/** 真正在录入文本的控件才交还给浏览器；滑块/复选框/取色器上的 Ctrl+Z 仍属撤销。 */
const TEXT_INPUT_TYPES = new Set([
  "text",
  "search",
  "url",
  "tel",
  "email",
  "password",
  "number",
  "date",
  "datetime-local",
  "month",
  "time",
  "week",
]);

/** 同一控件/手势的连续操作（滑块连拖、滚轮连滚）合并成一步。 */
const MERGE_WINDOW_MS = 400;
const HISTORY_LIMIT = 100;
const POSE_EPSILON = 1e-6;

/**
 * 统一撤销/重做协调器（A8）：基于单一线性 {@link UnifiedHistoryTimeline}，
 * 取代早期的「三套独立栈 + `performance.now()` 排序 + `#redoOrder` 平行数组」。
 *
 * 三类事务源全部适配为 `HistoryTransaction` 落入同一条时间线：
 * - `"presentation"`：Q2 预览设置（`ViewerStore` 切片快照，400ms 滑动合并）
 * - `"camera"`：Q1 视口视图（`view-change` 捕获的相机位姿 / 背景 / 网格 / 灯光预设）
 * - `"document"`：SDK 文档命令代理（仅在 `mode === "editor"` 下允许撤销/重做）
 */
export class HistoryCoordinator {
  readonly #el: SceneEditorElement;
  readonly #store: ViewerStore;
  readonly #timeline = new UnifiedHistoryTimeline({
    maxEntries: HISTORY_LIMIT,
    mergeWindowMs: MERGE_WINDOW_MS,
  });

  #docCanUndo = false;
  #docCanRedo = false;
  #replaying = false;
  #lastView: ViewState | null = null;
  #unsubscribeStore: (() => void) | null = null;

  constructor(el: SceneEditorElement, store: ViewerStore) {
    this.#el = el;
    this.#store = store;

    el.addEventListener("history-change", this.#onHistoryChange);
    el.addEventListener("view-change", this.#onViewChange);
    this.#unsubscribeStore = store.subscribe((next, prev, meta) =>
      this.#onPresentationChange(next, prev, meta),
    );
  }

  get canUndo(): boolean {
    return this.#timeline.canUndo(this.#scopeAllowed);
  }

  get canRedo(): boolean {
    return this.#timeline.canRedo(this.#scopeAllowed);
  }

  undo(): boolean {
    if (this.#el.exporting) return false;
    return this.#timeline.undo(this.#scopeAllowed) !== null;
  }

  redo(): boolean {
    if (this.#el.exporting) return false;
    return this.#timeline.redo(this.#scopeAllowed) !== null;
  }

  /**
   * 把当前相机位姿当成新基线。载入文档后的自动取景属于「打开」而不是「编辑」，
   * 不占一步撤销 —— 否则刚打开模型按 Ctrl+Z 会退回载入前的机位。
   */
  resetCameraBaseline(): void {
    const view = this.#readView();
    if (!view) return;
    this.#lastView = structuredClone(view);
    this.#timeline.clear("camera");
  }

  destroy(): void {
    this.#el.removeEventListener("history-change", this.#onHistoryChange);
    this.#el.removeEventListener("view-change", this.#onViewChange);
    this.#unsubscribeStore?.();
    this.#unsubscribeStore = null;
    this.#timeline.clear();
  }

  readonly #scopeAllowed = (scope: HistoryScope): boolean => {
    if (scope !== "document") return true;
    return this.#el.mode === "editor";
  };

  #onPresentationChange(next: ViewerState, prev: ViewerState, meta: ViewerMutationMeta): void {
    if (meta.source === "reset") {
      this.#timeline.clear("presentation");
      return;
    }
    if (meta.source !== "patch" || this.#replaying) return;

    const historyKeys = meta.keys.filter((key) => !TRANSIENT_VIEWER_KEYS.has(key));
    if (historyKeys.length === 0) return;

    const fromSnapshot = cloneViewerState(prev);
    let toSnapshot = cloneViewerState(next);
    const mergeKey = `presentation:${historyKeys.join(",")}`;

    const tx: HistoryTransaction & { to: ViewerState } = {
      scope: "presentation",
      mergeKey,
      timestamp: performance.now(),
      to: toSnapshot,
      undo: () => {
        this.#replaying = true;
        try {
          this.#store.applyFromHistory(cloneViewerState(fromSnapshot));
        } finally {
          this.#replaying = false;
        }
      },
      redo: () => {
        this.#replaying = true;
        try {
          this.#store.applyFromHistory(cloneViewerState(tx.to));
        } finally {
          this.#replaying = false;
        }
      },
      mergeWith: (incoming) => {
        const candidate = incoming as HistoryTransaction & { to?: ViewerState };
        if (!candidate.to) return false;
        tx.to = candidate.to;
        toSnapshot = candidate.to;
        return true;
      },
    };

    this.#timeline.push(tx);
  }

  readonly #onHistoryChange = (event: Event): void => {
    const detail = (event as CustomEvent<HistoryChangeDetail>).detail;
    this.#docCanUndo = detail.canUndo;
    this.#docCanRedo = detail.canRedo;
    if (this.#replaying) return;

    // 文档切换或清空历史：同步清掉旧文档命令代理。
    if (!detail.canUndo && !detail.canRedo) {
      this.#timeline.clear("document");
      return;
    }

    // 新命令会清空 redo 栈：压入一条指向 SDK CommandHistory 的代理事务。
    if (detail.canUndo && !detail.canRedo) {
      this.#timeline.push({
        scope: "document",
        timestamp: performance.now(),
        undo: () => {
          if (!this.#docCanUndo) return;
          this.#replaying = true;
          try {
            this.#el.undo();
          } finally {
            this.#replaying = false;
          }
        },
        redo: () => {
          if (!this.#docCanRedo) return;
          this.#replaying = true;
          try {
            this.#el.redo();
          } finally {
            this.#replaying = false;
          }
        },
      });
    }
  };

  readonly #onViewChange = (event: Event): void => {
    const detail = (event as CustomEvent<ViewChangeDetail>).detail;
    const nextView = structuredClone(detail.view);

    // 换文档：旧视图与旧命令属于上一个场景，整体重置时间线与基线。
    if (detail.source === "load") {
      this.#lastView = nextView;
      this.#timeline.clear();
      return;
    }

    if (!this.#lastView) {
      this.#lastView = nextView;
      return;
    }

    if (this.#replaying) {
      this.#lastView = nextView;
      return;
    }

    const slice = classifyViewDelta(this.#lastView, nextView);
    if (slice === null) return;

    const fromView = structuredClone(this.#lastView);
    this.#lastView = nextView;

    const tx: HistoryTransaction & { to: ViewState } = {
      scope: "camera",
      mergeKey: `view:${slice}`,
      timestamp: performance.now(),
      to: structuredClone(nextView),
      undo: () => this.#applyView(fromView),
      redo: () => this.#applyView(tx.to),
      mergeWith: (incoming) => {
        const candidate = incoming as HistoryTransaction & { to?: ViewState };
        if (!candidate.to) return false;
        tx.to = structuredClone(candidate.to);
        return true;
      },
    };

    this.#timeline.push(tx);
  };

  #applyView(view: ViewState): void {
    this.#replaying = true;
    try {
      const snapshot = structuredClone(view);
      this.#el.setViewState(snapshot);
      this.#lastView = snapshot;
    } finally {
      this.#replaying = false;
    }
  }

  #readView(): ViewState | null {
    try {
      return this.#el.getViewState();
    } catch {
      return null;
    }
  }
}

function cloneViewerState(state: ViewerState): ViewerState {
  return {
    ...state,
    animation: { ...state.animation },
  };
}

function classifyViewDelta(a: ViewState, b: ViewState): "camera" | "environment" | "lights" | "mixed" | null {
  const cameraChanged = !samePose(a.camera, b.camera);
  const envChanged =
    a.environment.background !== b.environment.background ||
    a.environment.gridVisible !== b.environment.gridVisible ||
    (a.environment.iblIntensity ?? 1) !== (b.environment.iblIntensity ?? 1);
  const lightsChanged =
    a.lights.ambient.color !== b.lights.ambient.color ||
    !near(a.lights.ambient.intensity, b.lights.ambient.intensity) ||
    a.lights.directional.color !== b.lights.directional.color ||
    !near(a.lights.directional.intensity, b.lights.directional.intensity);

  const count = Number(cameraChanged) + Number(envChanged) + Number(lightsChanged);
  if (count === 0) return null;
  if (count > 1) return "mixed";
  if (cameraChanged) return "camera";
  if (envChanged) return "environment";
  return "lights";
}

function samePose(a: ViewState["camera"], b: ViewState["camera"]): boolean {
  return (
    near(a.fov, b.fov) &&
    a.position.every((value, index) => near(value, b.position[index] ?? Number.NaN)) &&
    a.target.every((value, index) => near(value, b.target[index] ?? Number.NaN))
  );
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= POSE_EPSILON;
}

/**
 * Ctrl/Cmd+Z 与 Ctrl/Cmd+Y / Shift+Z。
 *
 * Studio 已在 `<scene-editor>` 上显式声明 `keyboard-shortcuts="none"`，
 * 因此宿主直接在正常冒泡阶段统一接管撤销快捷键，不再需要 capture 阶段硬抢。
 */
export function bindHistoryHotkeys(
  history: HistoryCoordinator,
  target: Window = window,
): () => void {
  const handler = (event: KeyboardEvent): void => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;

    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;

    if (isTextEntry(event.target)) return;

    const handled = key === "y" || event.shiftKey ? history.redo() : history.undo();
    if (!handled) return;

    event.preventDefault();
  };

  target.addEventListener("keydown", handler);
  return () => target.removeEventListener("keydown", handler);
}

function isTextEntry(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  if (element.isContentEditable) return true;
  if (element.tagName === "TEXTAREA") return true;
  if (element.tagName !== "INPUT") return false;
  return TEXT_INPUT_TYPES.has((element as HTMLInputElement).type);
}
