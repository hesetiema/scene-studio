# 进阶接入配方（Plugins / 后处理 / AI Agent / 框架封装）

本文档汇总 `@scenio/scene-editor` 的四类高频落地配方：
1. [业务 3D 工具插件：剖切、测量、标注](#1-业务-3d-工具插件剖切测量标注)
2. [后处理管线：通过 `setCustomRender` 接入 `EffectComposer`](#2-后处理管线通过-setcustomrender-接入-effectcomposer)
3. [AI / Agent 原生操控 3D 场景（MCP / Function Calling）](#3-ai--agent-原生操控-3d-场景mcp--function-calling)
4. [第一小时接入：React / Vue / Next.js 薄封装与统一 Loader](#4-第一小时接入react--vue--nextjs-薄封装与统一-loader)

---

## 1. 业务 3D 工具插件（剖切、测量、标注）

三个业务插件均从 `@scenio/scene-editor/three` 导出，通过 `isThreePluginHost(ctx.runtime)` 类型守卫接入 `ThreeRuntime`，**零 CSS、纯展示态（Q2，不写入持久化文档）、卸载自动释放全部 GPU 资源**。

- **关于持久化**：测量结果与标注默认是纯预览覆盖层；若需要随场景 JSON 持久化，请将其序列化到对应对象的 `metadata` 或通过 schema v6 的 `type: "custom"` 节点保存。
- **关于剖切面**：`createClippingPlugin` 基于 WebGL2 的全局 `renderer.clippingPlanes` 实现（`PlaneHelper` 已自动沿法向偏移 `+1e-3` 避免自裁切）；若启用 WebGPU 后端，请按 WebGPU 管线单独配置裁切。

```ts
import { defineSceneEditor } from "@scenio/scene-editor/element";
import {
  createClippingPlugin,
  createMeasurePlugin,
  createAnnotationPlugin,
} from "@scenio/scene-editor/three";

defineSceneEditor();
const el = document.querySelector("scene-editor")!;
await el.ready;

// 1) 剖切面插件（沿 Y 轴在 1.5m 处剖切，带不自裁切的 PlaneHelper）
const clipping = createClippingPlugin({ showHelper: true, helperSize: 6 });
el.use(clipping);
clipping.setAxisPlane("y", 1.5);
// 开关或清空：clipping.setEnabled(false); clipping.clear();

// 2) 测量插件（支持 pickSurfacePoint 点击拾取 + 两点距离 + 三点角度）
const measure = createMeasurePlugin({ color: 0xf59e0b });
el.use(measure);
const dist = measure.addDistance([0, 0, 0], [3, 4, 0], "柱距");
const angle = measure.addAngle([1, 0, 0], [0, 0, 0], [0, 1, 0], "直角");
console.log(dist.distance, angle.degrees); // 5, 90

// 3) 3D 标注插件（支持 addFromClientPoint 点击贴面打点 + getProjected 投影）
const annotations = createAnnotationPlugin({ color: 0x6366f1 });
el.use(annotations);
annotations.add({
  id: "valve-1",
  position: [1.2, 0.8, -0.4],
  normal: [0, 1, 0],
  title: "主阀门",
  body: "每季度巡检一次",
});

// 相机移动时获取屏幕投影坐标，同步宿主 HTML 气泡层
el.addEventListener("camera-change", () => {
  const projected = annotations.getProjected();
  // projected[i] = { id, title, body, screenX, screenY, inFront, facingCamera }
});
```

---

## 2. 后处理管线（通过 `setCustomRender` 接入 WebGL `EffectComposer`）

`ThreeRuntime.setCustomRender(fn, { onResize })` 允许在不破坏按需渲染（`FrameLoop` + `RenderDirty`）和重入保护的前提下，把最终绘制交给 Three.js `EffectComposer`（Bloom / SSAO / OutlinePass / TAA 等），并在 `resize()` 时自动同步尺寸。

> **注意**：`EffectComposer` 仅适用于默认 **WebGL2** 渲染器（`rt.rendererBackend === "webgl2"`）；若启用 WebGPU，请改用 Three.js WebGPU `PostProcessing` 节点管线。

```ts
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import * as THREE from "three";
import type { ThreeRuntime } from "@scenio/scene-editor/three";

await el.ready;
const rt = el.runtime as ThreeRuntime;
if (rt.rendererBackend === "webgl2") {
  const composer = new EffectComposer(rt.renderer as unknown as THREE.WebGLRenderer);
  composer.addPass(new RenderPass(rt.scene, rt.camera));
  composer.addPass(
    new UnrealBloomPass(new THREE.Vector2(el.clientWidth, el.clientHeight), 0.4, 0.3, 0.85),
  );

  // 接入按需渲染主循环，并由 ThreeRuntime.resize() 自动同步 composer 尺寸
  rt.setCustomRender(
    () => {
      composer.render();
    },
    {
      onResize: (w, h) => composer.setSize(w, h),
    },
  );
}

// 随时可恢复默认直绘：rt.setCustomRender(null);
```

---

## 3. AI / Agent 原生操控 3D 场景（MCP / Function Calling）

`@scenio/scene-editor` 核心入口（零 DOM、零 `three`、零网络）提供 `SCENE_TOOL_DEFINITIONS`（由 Zod 单一来源通过 `z.toJSONSchema()` 自动生成的 12 个 JSON Schema 工具，含 `MaterialSchema` / `ViewStateSchema` / `PrimitiveGeometrySchema` 完整字段）与 `createSceneToolExecutor(editor, { allowlist? })`：

- **对象级写入**（`add_object`、`remove_object`、`clone_object`、`reparent_object`、`set_transform`、`batch_transform`、`set_material`）全部走 **Zod 校验 + 可撤销原子命令**；
- **`set_view`** 经 `ViewStateSchema.parse()` 全量校验后写入持久化视图（非撤销栈）；**`select_objects`** 为瞬态选区；
- 支持 **`allowlist`** 权限收窄、`inspect_scene` 分页（`offset`/`limit`/`hasMore`），以及失败自动回滚的 **`executeTransaction(calls)`**（底层走 `editor.runInTransaction()`：同步还原命令、视图、选区与 redo/dirty 状态；事务内禁止 `undo`/`redo`，会被拒绝并回滚前面步骤）；
- **Headless vs 浏览器能力边界**：纯 Node 无头模式负责结构、Schema、层级与数值变换（不重建外部 glTF 或 `custom` 节点的派生几何；若需让无头 AI 做贴地/防穿模摆位，可在入库或首次加载时通过 `inspectModel()` 将包围盒缓存到 `object.metadata.bounds`）；实时渲染与射线拾取由浏览器 `<scene-editor>` 承担。

### 3.1 浏览器内嵌 AI 副驾驶（1 行绑定 `<scene-editor>`）

```ts
await el.ready;
const tools = el.createToolExecutor();
// 只读副驾驶可传 allowlist：el.createToolExecutor({ allowlist: ["inspect_scene", "select_objects"] })

const tx = await tools.executeTransaction([
  {
    name: "add_object",
    arguments: {
      id: "pillar-1",
      type: "primitive",
      name: "立柱",
      geometry: { kind: "cylinder" },
      position: [0, 1, 0],
      rotation: [0, 0, 0],
      scale: [0.5, 2, 0.5],
    },
  },
  {
    name: "set_material",
    arguments: { id: "pillar-1", material: { color: "#38bdf8", roughness: 0.3 } },
  },
]);
// 任意一步失败会自动回滚前面所有步骤（含视图/选区与历史 redo 栈）；成功后各步骤仍是普通可撤销命令
```

### 3.2 服务端 Node.js / MCP Server（无头模式，不装 `three` 也能跑）

```ts
import {
  createEmptyDocument,
  createSceneEditor,
  createSceneToolExecutor,
  FakeRuntime,
  SCENE_TOOL_DEFINITIONS,
} from "@scenio/scene-editor";

const editor = createSceneEditor({ runtime: new FakeRuntime() });
await editor.loadDocument(createEmptyDocument({ sceneId: "agent-draft" }));
const executor = createSceneToolExecutor(editor);

// 按 @modelcontextprotocol/sdk registerTool(name, config, handler) 注册：
for (const def of SCENE_TOOL_DEFINITIONS) {
  mcpServer.registerTool(
    def.name,
    {
      description: def.description,
      inputSchema: def.inputSchema,
    },
    async (args: Record<string, unknown>) => {
      const out = await executor.execute({ name: def.name, arguments: args });
      return { content: [{ type: "text", text: JSON.stringify(out) }] };
    },
  );
}

const doc = editor.getDocument();
```

---

## 4. 第一小时接入：React / Vue / Next.js 薄封装与统一 Loader

### 4.1 React 18/19 薄封装（含 TSX `JSX.IntrinsicElements` 声明、StrictMode 与 SSR）

在项目任意 `env.d.ts` 中补充 JSX 自定义元素类型声明（`HTMLElementTagNameMap` 已由 `@scenio/scene-editor/element` 自动提供）：

```ts
// src/scene-editor-jsx.d.ts
import type { DetailedHTMLProps, HTMLAttributes } from "react";
import type { SceneEditorElement } from "@scenio/scene-editor/element";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "scene-editor": DetailedHTMLProps<HTMLAttributes<SceneEditorElement>, SceneEditorElement> & {
        src?: string;
        "src-format"?: "glb" | "gltf" | "obj" | "stl";
        mode?: "viewer" | "editor";
        "decoder-cdn"?: boolean;
        "decoder-path"?: string;
        "environment-image"?: string;
        "tone-mapping"?: string;
        "keyboard-shortcuts"?: "auto" | "none";
      };
    }
  }
}
```

```tsx
import { useEffect, useRef } from "react";
import { defineSceneEditor, type SceneEditorElement } from "@scenio/scene-editor/element";

if (typeof window !== "undefined") defineSceneEditor();

export interface SceneViewerProps {
  src: string;
  height?: number | string;
  onLoad?: (detail: { sceneId: string; revision: number }) => void;
  onError?: (detail: { code: string; message: string }) => void;
}

export function SceneViewer({ src, height = 480, onLoad, onError }: SceneViewerProps) {
  const ref = useRef<SceneEditorElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleLoad = (e: CustomEvent<{ sceneId: string; revision: number }>) => onLoad?.(e.detail);
    const handleError = (e: CustomEvent<{ code: string; message: string }>) => onError?.(e.detail);
    el.addEventListener("load", handleLoad);
    el.addEventListener("error", handleError);
    return () => {
      el.removeEventListener("load", handleLoad);
      el.removeEventListener("error", handleError);
    };
  }, [src, onLoad, onError]);

  return (
    <scene-editor
      key={src}
      ref={ref}
      src={src}
      decoder-cdn
      environment-image="neutral"
      tone-mapping="neutral"
      style={{ display: "block", width: "100%", height }}
    />
  );
}
```

### 4.2 统一资产加载器（`createResolverAssetLoader`）

`createResolverAssetLoader` 已收口为唯一受推荐的加载器（与已 `@deprecated` 的 `createUniversalAssetLoader` 共用 `asset-normalize.ts`；仓库内也已无 `createUniversalAssetLoader` 调用方），完整支持 `GLB`/`GLTF`/`OBJ`/`STL`、Draco/KTX2/Meshopt、`AbortSignal`、进度上报与 `ResolvedAssetHandle.release()`。注意旧加载器的选项**不是**可直接照搬的超集：

- **默认行为说明**：`createResolverAssetLoader` 默认 `normalize: false`（保持原始世界尺寸，与原 `createUniversalAssetLoader` 默认 `normalize: true` 不同）；
- **开启 `normalize: true` 时的结构变化**：超出 `[0.2, 10]` 的模型会按 `targetSize` 等比缩放并居中贴地（`Y = 0`），且外层会包一层恒等变换 `THREE.Group` 防止文档位姿覆盖归一化结果。

```ts
import { AssetCache, createResolverAssetLoader } from "@scenio/scene-editor";

const cache = new AssetCache(
  createResolverAssetLoader({
    resolver: {
      resolve: async (assetId) => ({
        url: `/api/assets/${assetId}`,
        formatHint: "glb",
        release: () => { /* 释放 Blob URL 或 OPFS 读锁 */ },
      }),
    },
    normalize: true,       // 默认 false；开启后自动居中贴地并包一层 identity Group
    targetSize: 2.5,
    inspectMetadata: true, // 自动写入 asset.metadata（顶点数/面数/包围盒）
  }),
);
```
