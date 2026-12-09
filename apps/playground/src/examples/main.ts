/**
 * `examples.html` — the "what does the document model express?" page.
 *
 * Every demo builds its document in TypeScript, so this page runs on a fresh
 * clone where `public/data/` (gitignored customer geometry) is absent, and on
 * the published site. `minimal.html` proves the API works; this one shows the
 * three shapes a document can take: built-in primitives, real parent/child
 * hierarchy, and `custom` nodes hosted by a factory the app registers.
 *
 * The page also exercises the two 2026-11 runtime seams: `onFrame` (transient
 * animation without a clip) and `capability-degraded` (the runtime telling the
 * host what it had to skip instead of failing silently).
 */
import { SCHEMA_VERSION, type SceneDocument } from "@scenio/scene-editor";
import { defineSceneEditor, type SceneEditorElement } from "@scenio/scene-editor/element";
import type { ThreeRuntime } from "@scenio/scene-editor/three";
import * as THREE from "three";

const statusEl = document.querySelector<HTMLDivElement>("#status")!;
const logEl = document.querySelector<HTMLDivElement>("#log")!;
const tabsEl = document.querySelector<HTMLElement>("#tabs")!;
const titleEl = document.querySelector<HTMLElement>("#demo-title")!;
const descEl = document.querySelector<HTMLElement>("#demo-desc")!;
const docEl = document.querySelector<HTMLElement>("#doc-summary")!;
const runtimeEl = document.querySelector<HTMLElement>("#runtime-summary")!;

function log(line: string): void {
  logEl.textContent = `${new Date().toLocaleTimeString()}  ${line}\n${logEl.textContent ?? ""}`;
}

function viewState(
  position: [number, number, number],
  target: [number, number, number],
): SceneDocument["view"] {
  return {
    camera: { position, target, fov: 42 },
    lights: {
      ambient: { color: "#ffffff", intensity: 0.5 },
      directional: { color: "#ffffff", intensity: 1.1, position: [6, 12, 8] },
    },
    environment: { background: "#0b0f19", gridVisible: true },
  };
}

const PALETTE = ["#4f8ef7", "#7cc4ff", "#6ee7b7", "#f7b955", "#f472b6", "#a78bfa", "#38bdf8", "#94a3b8"];

/** Frames drawn since the current demo loaded — on-demand rendering means this only grows while something animates. */
let frames = 0;

/** Demo 1 — the eight `primitive` geometries plus a per-object material override. */
function primitivesDocument(): SceneDocument {
  const kinds = ["box", "sphere", "cylinder", "cone", "torus", "capsule", "icosahedron", "plane"] as const;
  const objects = kinds.map((kind, index) => {
    const column = index % 4;
    const row = Math.floor(index / 4);
    return {
      id: kind,
      type: "primitive" as const,
      name: kind,
      geometry: { kind },
      material: {
        color: PALETTE[index % PALETTE.length] ?? "#4f8ef7",
        metalness: 0.25,
        roughness: 0.35,
      },
      position: [(column - 1.5) * 2.2, 0.9, (row - 0.5) * 2.4] as [number, number, number],
      // A plane is a floor when laid down; the other kinds stay upright.
      rotation: (kind === "plane" ? [-Math.PI / 2, 0, 0] : [0, 0, 0]) as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
    };
  });

  return {
    schemaVersion: SCHEMA_VERSION,
    sceneId: "examples-primitives",
    revision: 1,
    objects,
    view: viewState([0, 6, 11], [0, 1, 0]),
  };
}

/** Demo 2 — real hierarchy: cloning the group is one undo step for the whole subtree. */
function hierarchyDocument(): SceneDocument {
  const blade = {
    type: "box" as const,
    geometry: { kind: "box" as const, width: 2.2, height: 0.16, depth: 0.5 },
    material: { color: "#7cc4ff", metalness: 0.5, roughness: 0.3 },
    rotation: [0, 0, 0] as [number, number, number],
    scale: [1, 1, 1] as [number, number, number],
  };

  return {
    schemaVersion: SCHEMA_VERSION,
    sceneId: "examples-hierarchy",
    revision: 1,
    objects: [
      {
        id: "floor",
        type: "primitive",
        name: "Floor",
        geometry: { kind: "plane", width: 18, height: 18 },
        material: { color: "#1a2233", roughness: 0.9 },
        position: [0, 0, 0],
        rotation: [-Math.PI / 2, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: "rotor",
        type: "group",
        name: "Rotor",
        position: [0, 1.6, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: "hub",
        type: "primitive",
        name: "Hub",
        parentId: "rotor",
        geometry: { kind: "cylinder", radiusTop: 0.55, radiusBottom: 0.55, height: 0.5 },
        material: { color: "#f7b955", metalness: 0.6, roughness: 0.25 },
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        ...blade,
        id: "blade-a",
        type: "primitive",
        name: "Blade A",
        parentId: "rotor",
        position: [1.2, 0, 0],
      },
      {
        ...blade,
        id: "blade-b",
        type: "primitive",
        name: "Blade B",
        parentId: "rotor",
        position: [-1.2, 0, 0],
        rotation: [0, Math.PI, 0],
      },
      {
        id: "tip",
        type: "primitive",
        name: "Tip",
        parentId: "blade-a",
        geometry: { kind: "sphere", radius: 0.28 },
        material: { color: "#f472b6", roughness: 0.3 },
        position: [1.1, 0.25, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
    ],
    view: viewState([6, 5, 9], [0, 1.4, 0]),
  };
}

/** Demo 3 — a `custom` node whose content only the app knows how to build. */
function customDocument(): SceneDocument {
  return {
    schemaVersion: SCHEMA_VERSION,
    sceneId: "examples-custom",
    revision: 1,
    objects: [
      {
        id: "floor",
        type: "primitive",
        name: "Floor",
        geometry: { kind: "plane", width: 16, height: 16 },
        material: { color: "#121a2a", roughness: 0.95 },
        position: [0, 0, 0],
        rotation: [-Math.PI / 2, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: "knot",
        type: "custom",
        name: "Knot",
        factory: "torus-knot",
        // `params` is opaque to the document layer: the factory owns its shape.
        params: { radius: 0.95, tube: 0.28, color: "#7cc4ff" },
        position: [0, 1.7, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
    ],
    view: viewState([0, 3.4, 7], [0, 1.6, 0]),
  };
}

interface Demo {
  readonly id: string;
  readonly label: string;
  readonly title: string;
  readonly description: string;
  build: () => SceneDocument;
  /** Runs after the document loads; returns the teardown for the next demo. */
  enter?: (el: SceneEditorElement, runtime: ThreeRuntime) => () => void;
}

const demos: readonly Demo[] = [
  {
    id: "primitives",
    label: "图元",
    title: "八种程序化几何",
    description:
      "每种图元都是文档里的一个节点（geom 只存参数，不存几何体），颜色来自 material 覆盖。没有 GLB、没有任何外部资源。",
    build: primitivesDocument,
  },
  {
    id: "hierarchy",
    label: "层级 + 克隆",
    title: "父子层级与整棵子树克隆",
    description:
      "Rotor 组带着 hub / blade / tip 三层子节点。选中 Rotor 点“克隆选中”，cloneObject 会复制整棵子树、重映射 id、并把副本插在原对象后面；一次撤销全部回退。",
    build: hierarchyDocument,
  },
  {
    id: "custom",
    label: "自定义节点",
    title: "registerObjectFactory + onFrame",
    description:
      "knot 节点只有工厂名与 params，几何与材质由页面里的工厂创建。onFrame 每帧转它一度，这是“没有动画 clip 也要逐帧改状态”的入口：有订阅者才跑 rAF，退订即停。",
    build: customDocument,
    enter: (el, runtime) => {
      const knot = runtime.getObjectById("knot");
      if (!knot) return () => {};
      const stop = el.onFrame(({ delta }) => {
        frames += 1;
        knot.rotation.y += delta * 0.7;
      });
      log(`onFrame 订阅：knot 每帧 +${(0.7).toFixed(1)} rad/s`);
      return stop;
    },
  },
];

function main(): void {
  defineSceneEditor(); // idempotent + SSR safe

  const el = document.querySelector<SceneEditorElement>("#viewport")!;
  const undoBtn = document.querySelector<HTMLButtonElement>("#undo")!;
  const redoBtn = document.querySelector<HTMLButtonElement>("#redo")!;
  const cloneBtn = document.querySelector<HTMLButtonElement>("#clone")!;
  const saveBtn = document.querySelector<HTMLButtonElement>("#save")!;

  let runtime: ThreeRuntime | null = null;
  let teardown = (): void => {};
  let canUndo = false;
  let canRedo = false;

  const renderStatus = (): void => {
    const selected = el.selectedIds.join(", ") || "-";
    statusEl.textContent =
      `dirty=${el.dirty}  revision=${el.revision}  selected=${selected}  ` +
      `backend=${runtime?.rendererBackend ?? "-"}  frames=${frames}`;
    undoBtn.disabled = !canUndo;
    redoBtn.disabled = !canRedo;
    cloneBtn.disabled = el.selectedIds.length === 0;
    saveBtn.disabled = !el.dirty;
  };

  // The summary tracks the *live* document, so a clone/undo shows up without a
  // reload — the count is read from the document, not from the loaded DTO.
  const renderDocSummary = (): void => {
    if (!el.isConnected || !runtime) return;
    const doc = el.getDocument();
    docEl.textContent = `${doc.objects.length} 个对象 · sceneId=${doc.sceneId}`;
  };

  // Failures arrive with a stable code; never parse the message.
  el.addEventListener("error", (event) => {
    const { code, message } = (event as unknown as CustomEvent<{ code: string; message: string }>)
      .detail;
    log(`[error] ${code}: ${message}`);
  });

  // A renderer that had to skip IBL or the contact shadow says so once.
  el.addEventListener("capability-degraded", (event) => {
    const { capability, reason } = (
      event as unknown as CustomEvent<{ capability: string; reason: string }>
    ).detail;
    log(`[degraded] ${capability}: ${reason}`);
  });

  el.addEventListener("selection-change", renderStatus);
  el.addEventListener("document-dirty", renderStatus);
  el.addEventListener("history-change", (event) => {
    const detail = (event as CustomEvent<{ canUndo: boolean; canRedo: boolean; lastCommand?: string }>)
      .detail;
    canUndo = detail.canUndo;
    canRedo = detail.canRedo;
    log(`history-change ${detail.lastCommand ?? ""}`);
    renderDocSummary();
    renderStatus();
  });

  // Host-side save: the SDK only emits `save-request`; nothing is persisted until
  // `markSaved` confirms the server's revision.
  el.addEventListener("save-request", (event) => {
    const { document, revision } = (
      event as unknown as CustomEvent<{ document: SceneDocument; revision: number }>
    ).detail;
    log(`save-request revision=${revision} objects=${document.objects.length}`);
    window.setTimeout(() => {
      el.markSaved(revision + 1);
      renderStatus();
    }, 150);
  });

  let selectSeq = 0;

  const select = async (demo: Demo): Promise<void> => {
    const seq = ++selectSeq;
    teardown();
    teardown = () => {};
    frames = 0;

    for (const button of tabsEl.querySelectorAll<HTMLButtonElement>("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.demoId === demo.id));
    }
    titleEl.textContent = demo.title;
    descEl.textContent = demo.description;

    const doc = demo.build();
    await el.loadDocument(doc);
    if (seq !== selectSeq) return;
    renderDocSummary();
    log(`loadDocument(${demo.id}) · ${doc.objects.length} objects`);

    if (demo.enter && runtime) {
      const run = demo.enter(el, runtime);
      teardown = run;
    }
    renderStatus();
  };

  const boot = async (): Promise<void> => {
    await el.ready;
    runtime = el.runtime as ThreeRuntime;
    runtimeEl.textContent = `backend=${runtime.rendererBackend}`;

    // Registered before the first load: the runtime resolves a `custom` node's
    // factory at mount time, so a late registration would miss the object.
    el.registerObjectFactory("torus-knot", (dto) => {
      const params = (dto.params ?? {}) as { radius?: number; tube?: number; color?: string };
      const geometry = new THREE.TorusKnotGeometry(
        params.radius ?? 0.9,
        params.tube ?? 0.26,
        180,
        28,
      );
      const material = new THREE.MeshStandardMaterial({
        color: params.color ?? "#7cc4ff",
        metalness: 0.45,
        roughness: 0.2,
      });
      const mesh = new THREE.Mesh(geometry, material);
      // The store still owns name / transform / userData / batching; the factory
      // only builds the content. Returning the wrapper hands `dispose` back.
      return {
        object: mesh,
        dispose: () => {
          geometry.dispose();
          material.dispose();
        },
      };
    });

    for (const demo of demos) {
      const button = document.createElement("button");
      button.dataset.demoId = demo.id;
      button.textContent = demo.label;
      button.addEventListener("click", () => {
        void select(demo).catch((error: unknown) => {
          log(`[fatal] ${error instanceof Error ? error.message : String(error)}`);
        });
      });
      tabsEl.append(button);
    }

    // Once a second is enough to read the frame counter; the per-frame path never
    // touches the DOM (that is what `onFrame` callbacks are for).
    window.setInterval(renderStatus, 1000);

    await select(demos[0]!);

    undoBtn.addEventListener("click", () => el.undo());
    redoBtn.addEventListener("click", () => el.redo());
    saveBtn.addEventListener("click", () => el.requestSave());
    cloneBtn.addEventListener("click", () => {
      const id = el.selectedIds[0];
      if (!id) return;
      void el
        .cloneObject(id, { offset: [1.8, 0, 0] })
        .then((newId) => {
          el.selectObject(newId);
          log(`cloneObject(${id}) → ${newId}`);
        })
        .catch((error: unknown) => {
          log(`[clone] ${error instanceof Error ? error.message : String(error)}`);
        });
    });
  };

  void boot().catch((error: unknown) => {
    statusEl.textContent = `初始化失败：${error instanceof Error ? error.message : String(error)}`;
    log(`[fatal] ${String(error)}`);
  });
}

main();
