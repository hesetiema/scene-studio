import { describe, expect, it } from "vitest";
import {
  UnifiedHistoryTimeline,
  type HistoryScope,
  type HistoryTransaction,
} from "../../src/studio/viewer/history-timeline";
import {
  createViewerStore,
  DEFAULT_VIEWER_STATE,
  TRANSIENT_VIEWER_KEYS,
} from "../../src/studio/viewer/viewer-state";

describe("UnifiedHistoryTimeline", () => {
  it("undoes and redoes across mixed scopes in exact linear order without wall-clock guesswork", () => {
    let clock = 1000;
    const timeline = new UnifiedHistoryTimeline({ now: () => clock });
    const log: string[] = [];

    const makeTx = (scope: HistoryScope, id: string): HistoryTransaction => ({
      scope,
      timestamp: (clock += 500),
      undo: () => log.push(`undo:${id}`),
      redo: () => log.push(`redo:${id}`),
    });

    timeline.push(makeTx("document", "d1"));
    timeline.push(makeTx("camera", "c1"));
    timeline.push(makeTx("presentation", "p1"));

    expect(timeline.canUndo()).toBe(true);
    expect(timeline.canRedo()).toBe(false);

    expect(timeline.undo()).toBe("presentation");
    expect(timeline.undo()).toBe("camera");
    expect(timeline.redo()).toBe("camera");

    // Pushing a new transaction truncates the undone tail ("p1").
    timeline.push(makeTx("camera", "c2"));
    expect(timeline.canRedo()).toBe(false);
    expect(timeline.undo()).toBe("camera");
    expect(timeline.undo()).toBe("camera");
    expect(timeline.undo()).toBe("document");
    expect(timeline.undo()).toBeNull();

    expect(log).toEqual([
      "undo:p1",
      "undo:c1",
      "redo:c1",
      "undo:c2",
      "undo:c1",
      "undo:d1",
    ]);
  });

  it("merges consecutive transactions with the same mergeKey within the merge window", () => {
    let value = 1;
    const timeline = new UnifiedHistoryTimeline({ mergeWindowMs: 400 });

    const pushSlider = (next: number, at: number) => {
      const from = value;
      value = next;
      const tx: HistoryTransaction & { to: number } = {
        scope: "presentation",
        mergeKey: "presentation:exposure",
        timestamp: at,
        to: next,
        undo: () => {
          value = from;
        },
        redo: () => {
          value = tx.to;
        },
        mergeWith: (incoming) => {
          const cand = incoming as HistoryTransaction & { to?: number };
          if (cand.to === undefined) return false;
          tx.to = cand.to;
          return true;
        },
      };
      timeline.push(tx);
    };

    pushSlider(1.2, 100);
    pushSlider(1.5, 250);
    pushSlider(2.0, 400);
    expect(timeline.size).toBe(1);

    // Outside the 400ms window → starts a second step.
    pushSlider(2.5, 1000);
    expect(timeline.size).toBe(2);

    timeline.undo();
    expect(value).toBe(2.0);
    timeline.undo();
    expect(value).toBe(1);
    timeline.redo();
    expect(value).toBe(2.0);
  });

  it("filters document scope in viewer mode while preserving document entries for editor mode", () => {
    const timeline = new UnifiedHistoryTimeline();
    const log: string[] = [];
    const viewerAllowed = (scope: HistoryScope) => scope !== "document";

    timeline.push({
      scope: "document",
      timestamp: 100,
      undo: () => log.push("undo:doc"),
      redo: () => log.push("redo:doc"),
    });
    timeline.push({
      scope: "presentation",
      timestamp: 600,
      undo: () => log.push("undo:pres"),
      redo: () => log.push("redo:pres"),
    });

    // In viewer mode, presentation undoes cleanly, then document is skipped (blocked).
    expect(timeline.undo(viewerAllowed)).toBe("presentation");
    expect(timeline.canUndo(viewerAllowed)).toBe(false);
    expect(timeline.undo(viewerAllowed)).toBeNull();

    // Returning to editor mode exposes the preserved document entry immediately.
    expect(timeline.canUndo()).toBe(true);
    expect(timeline.undo()).toBe("document");
    expect(log).toEqual(["undo:pres", "undo:doc"]);
  });

  it("supports scoped clear without disturbing other scopes", () => {
    const timeline = new UnifiedHistoryTimeline();
    timeline.push({ scope: "document", timestamp: 1, undo() {}, redo() {} });
    timeline.push({ scope: "camera", timestamp: 2, undo() {}, redo() {} });
    timeline.push({ scope: "presentation", timestamp: 3, undo() {}, redo() {} });

    timeline.clear("camera");
    expect(timeline.size).toBe(2);
    expect(timeline.undo()).toBe("presentation");
    expect(timeline.undo()).toBe("document");
    expect(timeline.undo()).toBeNull();
  });
});

describe("ViewerStore (pure Q2/Q4 state)", () => {
  it("keeps Q1 document fields out of ViewerState and emits typed mutation sources", () => {
    const store = createViewerStore();
    expect("background" in store.state).toBe(false);
    expect("grid" in store.state).toBe(false);
    expect("iblIntensity" in store.state).toBe(false);
    expect("lighting" in store.state).toBe(false);
    expect(TRANSIENT_VIEWER_KEYS.has("animation")).toBe(true);
    expect(TRANSIENT_VIEWER_KEYS.has("autoRotate")).toBe(true);

    const sources: string[] = [];
    const keysSeen: Array<readonly string[]> = [];
    const unsub = store.subscribe((_next, _prev, meta) => {
      sources.push(meta.source);
      keysSeen.push(meta.keys);
    });

    store.patch({ exposure: 1.5 });
    store.applyFromHistory({ ...DEFAULT_VIEWER_STATE, exposure: 1.0 });
    store.resetOnDocumentLoad({ explode: 0 });
    unsub();

    expect(sources).toEqual(["patch", "history", "reset"]);
    expect(keysSeen[0]).toEqual(["exposure"]);
    expect(store.state.exposure).toBe(1.0);
  });
});
