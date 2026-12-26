# TODOS

仓库当前版本号为 `0.9.0`（**尚未发到 npm**：`npm view @scenio/scene-editor dist-tags` 实测 `latest` 为 `0.8.0`）。`0.9.0` tag 在**本地**已存在但指向 `0598b33`（Phase 0–3 之前的提交），**origin 上没有该 tag**——发版前必须先移动/重建本地 tag，见 §〇 顶部提示。
技术架构、设计取舍与实测基准见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；面向 `1.0.0` 与大场景演进的五层最小熵增顶层设计及改进审计见 [docs/TOP_LEVEL_ARCHITECTURE.md](docs/TOP_LEVEL_ARCHITECTURE.md)。

> 当前基线（实测）：SDK 单测 **606 用例 / 67 文件** + playground 单测 **66 用例 / 7 文件**（合计 **672 用例 / 74 文件**），e2e **17 用例 / 8 spec**，`test:boundaries` = SDK **93 文件 / 322 边 / 0 循环 / 0 违规**（28 条许可懒引用）+ Playground **58 文件 / 123 边 / 0 循环 / 0 违规**，`test:release` 与 `test:pack`（含零解码器构建门禁）全部通过。SDK 单测在 `isolate: false` 下约 12–30 s（原逐文件隔离约 58 s）。

---

## 〇、`0.9.0`（本地 tag 未推；待发）

> **发版前必读**：本地 `refs/tags/0.9.0` 指向 `0598b33 chore(release): prepare 0.9.0`，之后已有 5 个提交（Phase 0–3 + 文档）与工作区改动尚未进 tag；`git push origin 0.9.0` 会发布**旧代码**。发布前在最终提交上执行 `git tag -f 0.9.0 && git push origin 0.9.0`（或删旧 tag 重建）。

自 `0.8.0` tag（2026-11-27）以来完成并准备随 `0.9.0` 发布的全部改动：

- **多对象批量变换 + Gizmo 空间 / 吸附 / 多选轴心**（原 §4「仍未排期」项已完成）：
  - `BatchTransformCommand`（含 500ms 滑动合并窗口 `mergeWith`），`applyBatchTransform()` 已接入 `EditorController` / `SceneEditor` / `<scene-editor>`；新增 `batch-transform-commit` 运行时事件，单次多选拖拽落成**一步原子撤销**。
  - `RuntimeContract` / `GizmoRig` / `ThreeRuntime` / `<scene-editor>` 全链路支持 `TransformSpace`（`world` | `local`，元素属性 `transform-space`）、`TransformSnap`（`setTransformSnap`）与多选质心轴心（centroid pivot）矩阵增量传播；Playground `TransformPanel` 已补齐坐标系与步进吸附控件。
  - `Transform` 类型从 `runtime/runtime-contract.ts` 迁回 `core/document/schema.ts`，消除了最后一根 `core → runtime` 纯类型反向边。
  - 单测覆盖 `batch-transform-command.test.ts`、`gizmo-space-snap.test.ts`、`transform-controls.test.ts`，e2e 覆盖 `critical-flows.spec.ts`。
- **CI E2E 补齐覆盖**：`.github/workflows/ci.yml` 的 `e2e` job 已纳入 `examples.spec.ts`、`viewer-mode.spec.ts`、`decoders.spec.ts`。
- **静态 glTF 资产实例合批**：无动画、无 `KHR_materials_variants` 的静态 glTF 资产子树现在按 `(assetId, sub-mesh, material)` 参与 `InstancedMesh` 合批，静态合批同步路径增加短路优化。
- **导出期全链路冻结与锁定**：`<scene-editor>` 新增 `exporting` getter 与 `data-exporting="true"`；导出期间禁止并发导出，暂停 OrbitControls / Gizmo / 动画，冻结文档写入、视角/相机/显示/灯光变更与键盘导航，恢复显示模式材质，并锁定 Playground 全部编辑面板与快捷键。
- **P0 可靠性修复 & P1 性能优化**：
  - 修复文档导出层级重复、glTF GPU 资源释放（`asset-dispose.ts`）、画布点击拖拽阈值、材质贴图覆盖、重连 canvas 泄漏、懒加载器 progress/credentials、历史保存合并边界、`embed.html` XSS 与 `examples.html` tab 竞态。
  - 并发资产加载、`TransformCommand.mergeWith` 滑动合并窗口、`createSelectionHighlightPlugin` 改用 `BoxHelper`（替代直接改材质 `emissive`，并在变换提交后同步包围盒）、增量灯光 diff、环境贴图 magic-byte 嗅探、`neutral-environment` 独立懒加载 chunk、幂等 `flushDisposers()`、`O(N)` 层级成环检测、关闭阴影时释放 target、热路径临时对象提升、Playground 灯光跟随与动画面板改为事件驱动（去掉空闲 rAF / 轮询）。
  - Playground `object-panel` 复制功能切到 SDK 的 `cloneObject()`。
- **Playground `vent/graph` 补齐单测**：`apps/playground/test/vent-graph/` 新增 5 个测试文件 / 55 个用例，覆盖四叉树、聚合链、样式合并、模型与碰撞。
- **五层最小熵增架构升级（Phase 0–3 / A1–A10，见 [docs/TOP_LEVEL_ARCHITECTURE.md](docs/TOP_LEVEL_ARCHITECTURE.md)）**：
  - **Phase 0（1.0 契约收口与边界扩展）**：`.` 入口补齐 `BatchTransformCommand` / `BatchTransformEntry` 导出对称性；`RuntimeContract` 按 6 个正交能力端口（`Scene` / `Camera` / `Interaction` / `Presentation` / `Animation` / `Export`）组合拆分；`AssetResolver.resolve()` 向后兼容扩展 `ResolvedAssetHandle`（`url` / `formatHint?` / 幂等 `release?()`）与 `AbortSignal`；`scripts/check-boundaries.mjs` 扩展至 `apps/playground`（规则 `P1`–`P4`）。
  - **Phase 1（渲染与交互核心去熵）**：新增通用异步竞态原语 `LatestTaskGuard` 并接入 `EnvironmentRig`；`ThreeRuntime` 补齐 `webglcontextlost` / `webglcontextrestored` 自愈闭环；`<scene-editor>` 新增集中状态机 `SessionGate`（`sessionPhase`）与 `keyboard-shortcuts="auto|none"` 快捷键所有权开关；`FrameLoop` 升级为全 SDK 唯一 rAF 所有者与 `RenderDirty` 脏位合批调度器（移除 `camera-rig.ts` 内 3 处独立 rAF，`loadDocument()` 保持非离屏首帧同步绘制）。
  - **Phase 2（宿主四象限状态与统一时间线）**：Playground `ViewerStore` 剥离 Q1 文档字段与重复撤销栈，仅保留 Q2/Q4；`BackgroundPanel` / `DisplayPanel` / `LightingPanel` 与 `ViewerController` 直接面向 `<scene-editor>` Q1 文档视图；`HistoryCoordinator` 切换至单一线性 `UnifiedHistoryTimeline`（`history-timeline.ts`），Studio 启用 `keyboard-shortcuts="none"` 并移除 capture 阶段抢键盘。
  - **Phase 3（宿主侧 OPFS 大文件离线缓存引擎）**：在 `apps/playground/src/studio/storage/` 落地控制面（IndexedDB）与数据面（OPFS 不可变 CAS）分离的离线缓存引擎，支持 Dedicated Worker `SyncAccessHandle` 流式 2PC 写入、零拷贝 `getFile()` 与 Range 随机读、`navigator.locks` 跨页签读写并发与租约安全 LRU 淘汰、启动孤儿 GC、多文件包持久化，并通过 `createOpfsAssetResolver` 接入 SDK `ResolvedAssetHandle` 租约闭环。

- **三大差异化能力补齐（已落地，配方见 [docs/RECIPES.md](docs/RECIPES.md)）**：
  - **业务高频 3D 插件 & 后处理钩子（`./three`）**：新增 `createClippingPlugin`（剖切面）、`createMeasurePlugin`（距离/角度测量）、`createAnnotationPlugin`（3D 标注投影）以及 `ThreeRuntime.setCustomRender()` / `RenderLoop.setCustomRender()`（无侵入接入 `EffectComposer`）。
  - **AI / Agent 原生 3D 场景协议（`.` & `./element`）**：新增零 DOM / 零 `three` 的 `SCENE_TOOL_DEFINITIONS`（12 个 JSON-Schema 工具）、`createSceneToolExecutor(editor)` 与 `el.createToolExecutor()`，直接适配 MCP Server 与 LLM Function Calling；对象写入经 Zod 校验 + 可撤销命令，`executeTransaction` 失败时经 `editor.runInTransaction()` 全量回滚（含视图/选区/redo/dirty）。
  - **加载器收口与第一小时 DX**：将 `normalize` / `targetSize` / `inspectMetadata` 与懒加载 `.obj`/`.stl` 收敛至 `createResolverAssetLoader`（`createUniversalAssetLoader` 标记 `@deprecated`，playground 已迁移、仓库内无调用方）；补齐 SSR 安全守卫、`.` 入口零静态 `three`（`B4` 守卫）、`HTMLElementTagNameMap`、StrictMode 插件保留、`llms.txt`、`custom-elements.json` 与 `CHANGELOG.md`。
- **实战宿主反馈收口（P0/P1 全部落地）**：
  - 合批标脏 `invalidate()`、`custom` 节点原地更新 `CustomObjectHandle.update` + `updateObjectParams()`、Z-up 一等支持（`upAxis?: "y" | "z"` / `<scene-editor up-axis>`）、受管只读叠加层 `overlayRoot` / `registerOverlay()` / `autoClipPlanes` / `invalidateBounds()`。
  - Gizmo 轴向约束 `setTransformAxes()` + `isGizmoDragging` + `gizmo-drag-start/end`、WebGL `context-lost` / `context-restored` 事件、受控模式 `syncObjectTransform()` + `<scene-editor history="external">`、`OrbitControlsLike` / `TransformControlsLike` / `Transform` 类型收口，以及解码器 chunk 隔离（零解码器宿主 `vite build` 零 Draco/Basis WASM 残留）。

---

## 一、已完成里程碑

### `0.8.0`（2026-11-27）

> 对照 r3f / TresJS 补齐三处架构短板 + 两个真实缺口；公开入口仍是三个，未删任何导出。

- **逐帧扩展点 `onFrame`**：`RuntimeContract.onFrame?(cb)` 在 mixer 之后、draw 之前执行；唯一 rAF 所有者抽成 `src/three/viewer/frame-loop.ts`，`shouldRun()` = clip 在播**或**有订阅者（订阅者清零即停车，保持按需渲染）。首个 delta 归零、delta 夹在 0.1s、复用 `{ delta, elapsed }` 避免 GC 抖动；`FakeRuntime.advanceFrame()` 供 node 环境确定性驱动。
- **可异步构造的渲染器 + 明确降级**：`rendererFactory` 可返回 Promise（WebGPU 需 `await renderer.init()`），走 `ThreeRuntime.create(options)`；同步路径拿到 Promise 抛 `render-init-failed`。新增 `rendererBackend` 与 `capability-degraded` 事件（`ibl` / `webgpu` / `contact-shadow`，每能力最多一次），取代静默跳过。
- **`type: "custom"` 节点 + `registerObjectFactory`**：文档 schema **v6**（v5→v6 仅新增节点类型与可选 `factory`/`params`）；缺工厂响亮失败（`loadDocument` 逐对象报 `error` 继续，`addObject` reject），不画占位体。
- **`cloneObject(id, { offset })`**：子树深拷贝、fresh id、父子重映射、root-first 挂载、失败回滚，整次克隆为**一步撤销**。
- **`examples.html`**：三条 tab（八种图元 / 层级子树克隆 / custom + onFrame），全 TS 程序化建文档，全新 clone 无需 `public/data` 即可跑，并随 GitHub Pages 发布。

### `0.7.0` – `0.7.1`（2026-11）

- **查看器 / 编辑器分离与 Playground 查看优先**：新增 `mode="viewer|editor"`（镜像到 `data-mode`）；viewer 不加载 TransformControls，点选与编辑快捷键仅在 editor 生效。Playground 首页默认查看态，顶栏切换编辑态；移除原 `?demo=` 场景体系。
- **动态 `src` 已移除**：`src` 只在连接时读取一次，运行后修改为刻意空操作（发一次 `console.warn`）。
- **包不附带 CSS**：移除 `scene-editor.css` 与 `./style.css` 导出，元素为无样式 light DOM 自定义元素。
- **查看器核心与对标**：动态内容相对裁剪面、`slot="error"` 失败态视觉出口、`load` 延后至取景完成、无 `Content-Length` 渐近进度条、`prefers-reduced-motion` 支持、`decoder-path` / `decoder-cdn` 懒装配 Draco/KTX2/Meshopt、材质变体切换立即重绘、`dirty` 改为与上次干净视图对比。
- **性能与内存**：按世界坐标分块的 `InstancedMesh` 合批（≤256/块，`instancing` 属性可控；5k 对象 1 881 → 13 draw calls、p95 28.1 → 17.0 ms）、占位资源按内容共享与引用计数（5k 盒 26.5 → 11.0 MB JS 堆）、资产内部同材质静态合并（200 → 1 mesh）、>2 000 三角形按需动态加载 `three-mesh-bvh` 加速拾取（130k 三角形 12.0 → 0.10 ms）、单 mixer 多 clip 混播（`playAnimationBlend`）。
- **接入样板收敛**：`createSceneDocument` / `createDocumentFromAsset` / `createEmptyDocument`、`createFileBundleUrl` + `el.loadFiles()`、`el.exportDocument()`（按文档位姿导出 GLB/glTF/OBJ）、`downloadBlob()` + `el.toBlob()`、`display-mode` / `explode` 属性化 rig、`LIGHTING_PRESETS`。
- **BIM 外迁 & OIDC 发版**：BIM/FBX/Revit 加载从 SDK 迁至 `apps/playground/src/vent/bim/`；`0.7.1` 起通过推 tag + npm OIDC 信任发布全自动发包。

---

## 二、当前剩余与下一步

### 推荐优先推进

1. **推送 `0.9.0` tag 完成 OIDC 发布**：版本号与发布门禁已就绪；注意本地旧 `0.9.0` tag 指向 `0598b33`（见本章顶部），须在最终提交上 `git tag -f 0.9.0` 后再 `git push origin 0.9.0`，由维护者明确执行。
2. **已完成：Vitest 单测提速**：SDK 配置改为 `pool: "threads"` + `isolate: false`（无 `vi.mock`，happy-dom 文件按文件切换环境，SSR 测试仍保持 node），在本机从 58 s 降到约 12 s（581 用例全绿）。若后续引入模块 mock，需重新评估隔离。
3. **迈向 `1.0.0` API 冻结前评审**：`BatchTransformCommand` 导出对称性、`RuntimeContract` 六大能力域与 `ResolvedAssetHandle` 契约已在 Phase 0 收口；剩余工作为冻结前最后一次审查元素层与 facade 方法命名对称性及 `1.0.0` semver 承诺。

### 实战宿主反馈（来自 `label-tool` 重构）与 `1.0.0` 收口清单

在真实垂直 3D 标注宿主（KITTI Z-up、高频点云/体素/轨迹叠加层、外部多帧 `TrackStore` 真相源）落地重构验证后，P0 / P1 共 10 项收口已**全部落地**：

- **类型收口**：
  - `OrbitControlsLike` / `TransformControlsLike` 事件名分别收窄为 `"change" | "start" | "end"` 与 `"mouseDown" | "objectChange" | "mouseUp"`，消除 `three@0.186` 真实控件返回值的类型强转。
  - `SceneObjectDTO` 与 `SceneDocument` 的 `position / rotation / scale` 对齐为 `Transform` 只读元组类型（保持 Zod 运行时零 `Object.freeze` 开销），支持直接 `{ ...transform }` 展开。
- **P0（非 glTF / 垂直工业 3D 宿主接入能力）**：
  1. **合批标脏 `invalidate()`**：`RuntimeContract` / `ThreeRuntime` / `FakeRuntime` / `<scene-editor>` 公开走 `FrameLoop` 脏位合批的 `invalidate()`（区别于同步立即绘制的 `render()`），同 tick 多次标脏合并为单次 WebGL draw。
  2. **`custom` 节点原地更新钩子**：`CustomObjectHandle` 支持可选 `update?(params, dto): void`，并配套 `runtime.updateObjectParams(id, params)` 与 `el.updateObjectParams(id, params)`，高频外观变更原地生效、无需 `removeObject + addObject`。
  3. **Z-up 坐标系一等支持（`upAxis?: "y" | "z"`）**：`ThreeRuntimeOptions` 与 `<scene-editor up-axis="y|z">` 提供构造期选项，统一驱动 `camera.up`、默认 `GridHelper` 朝向（XY 平面）、`camera-rig` 旋转基准轴与 `framing` / `autoFrame` / `frameViewer` 方向。
  4. **受管只读叠加层（Overlay）与裁剪面协作**：`ThreeRuntime` 提供 `overlayRoot` 与 `registerOverlay(object)`（不进文档、不参与拾取/Gizmo/接触阴影/导出，自动纳入 `near/far` 包围盒估算且无文档对象时可供 `autoFrame()` 回退），并提供 `autoClipPlanes?: boolean` / `setAutoClipPlanes()` 与 `invalidateBounds()`。
- **P1（交互专业度、可观测性与构建产物）**：
  5. **Gizmo 轴向自由度约束与拖拽态事件**：全链路暴露 `setTransformAxes({ x?, y?, z? })` / `transformAxes`（透传 `TransformControls.showX/Y/Z`）、`isGizmoDragging` 及 `gizmo-drag-start` / `gizmo-drag-end` 事件（含拖拽中 detach 兜底配对）。
  6. **WebGL 上下文丢失/恢复事件出口**：`RuntimeEventMap` / `SceneEditorEventMap` / `<scene-editor>` 派发 `context-lost` / `context-restored` 事件。
  7. **外部真相源（Controlled Mode）**：新增无历史同步入口 `syncObjectTransform(id, transform)` 与 `<scene-editor history="internal|external">` 属性；`external` 模式下 Gizmo 提交走静默同步并派发 `transform-commit` / `batch-transform-commit` CustomEvent，且不截获宿主 `Ctrl/Cmd+Z/Y`。
  8. **零解码器使用时的构建产物瘦身**：`packages/scene-editor/vite.config.ts` 将 `lazy-decoders` 与 `universal-asset-loader` 拆分为独立 chunk（`createDefaultModules()` 延迟求值），并在 `scripts/pack-smoke.mjs` 增加零解码器 Vite 构建门禁，确保仅用 `@scenio/scene-editor` + `@scenio/scene-editor/three` 的宿主 `dist/` 不残留 Draco/Basis WASM。

### 社区对标与 `1.x` 重点关注方向（借鉴 Pascal Editor / Forge Studio / Prismbox）

对照社区最新 Web 3D 编辑器与 AI 工具（Pascal Editor `@pascal-app/mcp`、Forge Studio、Prismbox），结合本仓库“生产级可嵌入 SDK + 零宿主 I/O”定位，后续重点跟踪以下 4 项高 ROI 演进（不破坏主包三入口与零 I/O 不变量）：

1. **独立周边包 `npx @scenio/scene-editor-mcp`**（借鉴 Pascal Editor `@pascal-app/mcp`）：在独立包中封装 `@modelcontextprotocol/sdk` 与 stdio/HTTP 传输层，复用主包 `createSceneToolExecutor` / `SCENE_TOOL_DEFINITIONS`，实现 Claude Code / Cursor / Codex 一行接入读写 `scene.json` 并可选联动浏览器 `<scene-editor>` 实时预览。
2. **结构化场景 Diff 与 AI 变更审核条**（借鉴 Forge Studio 非破坏性 Patch + Prismbox Real-time Diff Strip）：在 `core/document/` 提供纯函数 `diffSceneDocument(before, after)`（输出 `added`/`removed`/`updated` 字段级摘要），同时服务宿主保存冲突对比视图与 AI `executeTransaction()` 执行后的可视化确认/一键回滚条。
3. **纯 Node Headless AI 空间感知约定（`metadata.bounds`）**（补齐 Pascal headless 无法重建派生几何的短板）：无需升 schema，鼓励宿主在资产入库或首次加载时用 `inspectModel()` 将世界包围盒缓存到 `object.metadata.bounds`，使无头 Node 下的 AI 工具具备贴地对齐、等距排布与防穿模能力。
4. **`1.x` 独立 Toolkit 周边包评估**（按依赖隔离与发布节奏拆包）：主包 `@scenio/scene-editor` 保持精简核心三入口；未来当周边能力独立成熟时，优先评估将 Playground 的 OPFS + IDB + Worker 离线大文件缓存引擎（零 `three` 依赖）独立为 `@scenio/scene-editor-storage`，以及在业务 3D 插件数量增长后评估 `@scenio/scene-editor-plugins`。

### 已知延后 / 暂未排期

- **`data-surface` / `surfaceFromPoint()`**：跟随蒙皮网格运动的热点，明确延后。
- **「默认相机 / morph 预设」持久化进文档**：当前只在元素属性层；`view` schema 不需要改动就不动。
- **更细粒度的视锥剔除**：当前为块级（256 实例一个包围球）。再往下需用更小块（换 draw call）或 GPU 剔除（`BatchedMesh`），成本高于当前收益，暂不做。
- **进度条的解析阶段细分**：网络字节曲线已可用，GLB → 场景图解析仍是最后一跳；分帧解析或假进度收益不抵复杂度，暂不做。

---

## 三、与 model-viewer 的对照

并排对照场景 `minimal.html?demo=compare` 已随 `?demo=` 体系移除；历史对齐结论保留备查：

- **已对齐**：色调映射默认（预览 `neutral`）、`neutral` 环境预设、接触阴影算法、取景（`updateFraming()`）、`shadow-intensity` / `shadow-softness`、viewer 无编辑交互、声明式加载与槽位（`embed.html`）、变体 / 内嵌相机 / morph targets、热点回路（`positionAndNormalFromPoint` → `slot="hotspot-*"` → `updateHotspot`）。
- **缺口**：`data-surface` / `surfaceFromPoint()`（延后）。
- **残留微差**（取样/版本差异，非算法差异）：双栏动画相位漂移；three 版本差异导致环境照明平均亮度约 5% 差值。

---

## 四、明确不做（YAGNI）

- **CRDT / 实时多人协作**：面向单用户；并发编辑走 `revision` 校验 → 结构化冲突 → 宿主决策，不预留 CRDT 代码。
- **插件面板槽位**：`install(context)` 已交付，无真实需求不造猜测性 UI 槽位 API。
- **按产品拆包**：保持单包三入口（`.` / `./element` / `./three`）；单产品领域代码放 `apps/`。
- **AR / XR**：`ar` / `ar-modes` / `quick-look` / `xr-environment` 明确不做。
- **`interaction-prompt`**：查看器只画 canvas，装饰提示归宿主。

---

## 五、发布流程（推 tag → OIDC 自动发布）

- scope `@scenio` 已在 npm 上；`latest` 一律以 `npm view @scenio/scene-editor dist-tags` 为准，不在文档里写死。当前文档格式为 **schema v6**（v3–v6 仅追加可选字段或新节点类型）。
- **日常发版**：改版本号（`package.json` + `bootstrap-version.ts` + 文档声明）→ 跑发布前门禁 → 提交 → 推与版本号一致的 tag → `.github/workflows/publish.yml` 通过 **npm OIDC 信任发布**自动发包并生成 provenance（无 npm token、无人工 OTP；要求 npm ≥ 11.5.1、node ≥ 22.14、GitHub 托管 runner）。
- **发布前必跑**：`pnpm test` → `pnpm typecheck` → `pnpm build` → `pnpm test:boundaries` → `pnpm test:release` → `pnpm test:pack`。
- **一次性信任发布配置**（npmjs.com → `@scenio/scene-editor` → Settings → Trusted Publisher → GitHub Actions，全部大小写敏感、npm 保存时不校验字段）：
  - `Organization or user` = `hesetiema`
  - `Repository name` = `scene-studio`（不带 owner 前缀）
  - `Workflow filename` = `publish.yml`（裸文件名）
  - `Environment name` = 留空
  - `Allowed actions` = 必须勾 `npm publish`（否则退化为需人工 OTP 的 staging）
  - Publishing access 设为「Require two-factor authentication and disallow tokens」。
  - CLI 等价命令（本机需用 `npx --yes npm@latest`）：`npx --yes npm@latest trust github @scenio/scene-editor --repo hesetiema/scene-studio --file publish.yml --allow-publish --yes`。
- **排错与可观测性**：
  - 成功注解：`npm OIDC exchange: 201 -- trusted publisher claims match`。
  - 探针报 `404 OIDC token exchange error - package not found` **不是包不存在**，而是上述 Trusted Publisher 字段未匹配上 claims，逐项核对即可。
  - Actions job 日志匿名不可读（403），注解（`::notice::` / `::error::`）是唯一匿名通道：`GET /repos/hesetiema/scene-studio/commits/<sha>/check-runs` → `GET /repos/hesetiema/scene-studio/check-runs/<id>/annotations`。
  - `npm view ... dist-tags` 有 CDN 缓存，发版后几十秒内可能仍返回旧值，稍后重查即可。
