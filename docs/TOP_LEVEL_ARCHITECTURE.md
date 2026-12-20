# 顶层解耦架构设计、改进点审计与落地评估

> **文档定位**：本文档沉淀 `scene-studio` 面向 `1.0.0` 及多业务（通用 3D 编辑 / 嵌入式查看 / 大规模 BIM & 数字孪生）演进的**五层最小熵增顶层架构蓝图**，基于当前仓库（`0.9.0`）代码实证列出 **10 项具体改进点（A1–A10）**，并给出**关键模块的具体接口设计与分阶段落地评估**。
>
> **与其他文档的分工**：
> - [AGENTS.md](../AGENTS.md)：仓库硬不变式（1–10）与边界约束（本设计全部严格遵守，不破任何一条不变式）。
> - [docs/ARCHITECTURE.md](ARCHITECTURE.md)：当前已交付版本的架构现状、24 条历史决策与实测基准。
> - [TODOS.md](../TODOS.md)：版本里程碑与明确不做清单（§4 YAGNI：不做 CRDT、不做插件面板槽位、不做按产品拆包、不输出 CSS）。

---

## 一、最小熵增公理与全局拓扑

### 1.1 五条最小熵增公理

3D 场景系统的长期熵增几乎全部来自三件事：**状态多源真相、依赖网状双向化、领域知识向下渗透**。以下五条公理构成系统演进的硬护栏：

1. **严格单向 DAG（零循环依赖）**：依赖严格单向流动（`业务 → 界面/状态/交互 → 渲染 / 存储 → 底层基础`），全图 0 循环（含 `import type` 循环），由自动化静态门禁强制执行。
2. **状态四象限物理隔离**：严格切分**持久化文档态（Q1）**、**会话预览态（Q2）**、**纯界面壳态（Q3）**、**高频手势瞬态（Q4）**。每类数据有且仅有一个权威写入源（SSOT），Q2/Q3/Q4 永不污染文档与 `dirty` 状态。
3. **契约按能力域正交，遏制扁平膨胀**：单一渲染接缝（`RuntimeContract`）对外不变，对内按正交能力域（Capability Facets）归组；业务差异通过受控扩展点（`type: "custom"` / `Plugin` / 宿主编排）注入，绝不向通用内核泄漏行业模型。
4. **纯逻辑与副作用（DOM / GPU / I/O）物理剥离**：文档校验、命令历史、状态机、空间计算必须在零 DOM、零 GPU 的纯 Node 环境下确定性单测。
5. **所有权显式闭环**：每一份 GPU 资源、Blob URL、OPFS 租约、rAF 帧循环、DOM 监听器与异步任务 Token，都必须具备唯一所有者与确定性销毁/回收路径。

### 1.2 全局五层解耦拓扑

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ L5 业务层（Business / Domain）                                              │
│   产品形态与行业应用（Studio / Vent 通风感知 / Embed / 行业孪生）             │
│   领域实体映射（BIM/IoT/权限）· custom 工厂注册 · Plugin 装配 · 宿主 I/O      │
└───────────────────────────────┬───────────────────────────────┬────────────┘
                                │ 意图 / 文档 / 工厂注册         │ 宿主持久化与寻址
┌───────────────────────────────▼───────────────────────────────┐            │
│ L4 界面 / 状态 / 交互层（UI / State / Interaction）             │            │
│  ┌─────────────────┐  ┌──────────────────┐  ┌──────────────┐  │            │
│  │ UI 投影平面      │  │ 四象限状态平面    │  │ 交互仲裁平面  │  │            │
│  │ Headless Facade │←─│ Q1 Document(SSOT)│←─│ SessionGate  │  │            │
│  │ <scene-editor>  │  │ Q2 Presentation  │  │ Pointer 排他  │  │            │
│  │ Panels / 2D叠加 │  │ Q3 UI Chrome     │  │ Keymap Scope │  │            │
│  └─────────────────┘  │ 统一事务时间线    │  └──────────────┘  │            │
│                       └────────┬─────────┘                    │            │
└────────────────────────────────┼──────────────────────────────┘            │
                                 │ 能力分域契约（RuntimeContract）             │
        ┌────────────────────────┴────────────────────────┐                  │
        ▼                                                 ▼                  ▼
┌─────────────────────────────────────────┐   ┌───────────────────────────────┐
│ L3 渲染层（Rendering）                   │   │ L2 存储层（Storage & Assets）  │
│  纯投影机 + 统一脏位六阶段帧管线          │   │  ┌─────────────────────────┐  │
│  R5 能力分域门面（6 Ports）              │   │  │ 文档控制面（IndexedDB）  │  │
│  R4 唯一装配根 + 逻辑场景图 ObjectStore  │   │  │ Revision 乐观锁/冲突/草稿 │  │
│  R3 正交 Rigs（舞台/资产/覆盖/交互）     │   │  ├─────────────────────────┤  │
│  R2 唯一帧调度器 + 合批/静态合并/BVH     │   │  │ 资产数据面（OPFS CAS）   │  │
│  R1 HAL（WebGL2/WebGPU/恢复/零泄漏回收） │   │  │ Worker 流式2PC/零拷贝读  │  │
└────────────────────┬────────────────────┘   │  │ Web Locks 租约/LRU 淘汰  │  │
                     │                        │  └─────────────────────────┘  │
                     └────────────────────┬───┴───────────────────────────────┘
                                          ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ L1 底层基础层（Foundation / Infrastructure — 零业务、零 DOM、零 Three）       │
│  Schema & 迁移链 · Command/History · TypedEventBus · DisposerStack         │
│  封闭错误码 · LatestTaskGuard · 纯数学/空间索引（Orbit/Quadtree/Layout）      │
│  架构免疫系统（check-boundaries / FakeRuntime / visual / perf / pack）       │
└────────────────────────────────────────────────────────────────────────────┘
```

### 1.3 四条标准跨层闭环数据流

任何新需求落地前，必须明确归属到以下 4 条单向闭环之一：

1. **编辑写入流**：`UI/Gizmo 手势结束` → `SessionGate 放行` → `Command(execute + mergeWith)` → `EditorController 更新 Q1 文档` → `RuntimeContract 增量投影` → `invalidate(DirtyBits)` → `单次绘制 + 派发 history-change` → `UI 重绘`。
2. **预览调节流**：`属性/面板输入` → `更新 Q2 Presentation` → `RuntimeContract 对应 Rig` → `invalidate(DirtyBits)`（**零文档写入、零 `dirty` 变更**）。
3. **保存与冲突流**：`requestSave()` → `SDK 发出 save-request(doc, revision)` → `宿主存储通道（IDB 草稿 / HTTP PUT）` → 成功 `markSaved(rev)`；冲突则 `applyRemote()` 抛 `{ base, local, incoming }` → `宿主决策 UI`。
4. **领域扩展流**：`业务数据更新（IoT/BIM）` → `业务层按 objectId 映射` → 经由 `custom factory` / `onFrame` / `2D 投影坐标` 驱动表现，内核零感知行业模型。

---

## 二、五层解耦详细架构设计

### 2.1 L5 业务层（Business / Domain）

* **职责**：定义产品形态与行业语义（Studio、Vent 通风感知、Embed 嵌入页等）、组装运行时与插件、维护业务实体与 3D 节点的弱引用映射、持有后端传输与冲突决策 UX。
* **解耦铁律**：
  * 业务对象（如 IoT 测点、楼层关系、审批状态）仅通过稳定的 `object.id` 与场景文档关联，绝不把行业大字段写入通用 `SceneDocument`。
  * 行业特有加载器（如 `apps/playground/src/vent/bim/` 的 Revit/FBX 装载）留在应用层；跨业务可复用的自定义图元通过 `type: "custom"` + `{ factory, params }` + `registerObjectFactory()` 接入。
  * 业务层行为扩展统一通过 `Plugin.install(context)` 消费公开契约，禁止穿透访问渲染器私有状态。

### 2.2 L4 界面 / 状态 / 交互层（UI / State / Interaction）

按**状态、交互、界面**三条正交轴线切分：

#### 1. 四象限状态模型

| 象限 | 权威源（SSOT） | 持久化 | 标脏 | 切文档行为 | 典型字段 |
|---|---|---|---|---|---|
| **Q1 Document** | `EditorController` | 是（JSON v6） | 是 | 整体替换 + 重置基线 | 节点树、TRS、材质覆盖、`view` |
| **Q2 Presentation** | `ViewerAttributes` / `SessionStore` | 否 | 否 | 按字段复位（如 `explode → 0`）或保留（`mode`） | `mode`、`display-mode`、`explode`、`tone-mapping`、`exposure`、`selectedIds`、`variantName` |
| **Q3 UI Chrome** | 宿主 Shell 内部 | 否 | 否 | 独立维持 | 面板折叠、欢迎屏、冲突条显隐、Toast、Hover |
| **Q4 Transient** | 运行时 Rig 内部 | 否 | 否 | 取消归零 | Gizmo 拖拽中矩阵、Orbit 阻尼、滑块未松手值、进度采样 |

* **铁律**：UI 面板严禁在本地 Store 拷贝一份 Q1 副本再做双写；面板对 Q1 字段只做只读投影 + 写意图派发。
* **宿主统一事务时间线**：SDK 保持 `CommandHistory` 仅管 Q1 文档命令；宿主若需同时撤销文档/预览/相机，使用单一线性 `UnifiedHistoryTimeline` 承载统一接口的 `HistoryTransaction`，按 `scope` 在 `viewer` 模式下过滤，取代多栈时间戳拼装。

#### 2. 交互仲裁平面（SessionGate + 排他输入链 + 作用域快捷键）
* **集中会话门禁状态机**：`booting` → `viewing` ↔ `editing` → `exporting` / `disposed`，所有写入入口统一经由集中门禁守卫校验，消除分散在方法内的 `if (exporting)` / `if (mode === "viewer")` 漏网风险。
* **指针排他优先级链**：`DOM UI/Slot Overlay` > `Gizmo Drag` > `Click-to-Select（位移阈值判别）` > `OrbitControls` > `Page Scroll（touch-action-owner 守护）`。
* **快捷键作用域栈**：统一焦点分类（`TextEditing` 文本录入控件交还浏览器原生撤销，`NonTextControl` 如滑块/复选框/画布放行快捷键）+ 按作用域顺序派发（`Modal` > `TextEditing` > `EditViewport` > `ViewViewport` > `Global`），并通过元素显式配置（如关闭元素内置键盘接管）取代 `window` capture 阶段硬抢。

#### 3. 界面投影平面
* **Headless 优先**：`createSceneEditor()` 零 DOM、框架无关。
* **薄壳元素 `<scene-editor>`**：坚持无样式 Light DOM；属性翻译归 `viewer-attributes.ts`，槽位与热点归 `slot-chrome.ts`，纯数学归 `attribute-math.ts`，门禁归 `session-gate.ts`，元素主文件只保留 7 阶段连接装配与公共 Facade 转发。
* **2D 空间叠加协议**：Hotspot 与类似 `vent/graph` 的 2D 图元层只消费 `projectPoint / projectHotspot` 投影坐标 + `camera-change` 事件（零空闲轮询），在 2D 平面自治碰撞避让与聚合，点击只回传业务 ID。

### 2.3 L3 渲染层（Rendering）

细分为内部五级分层（R5→R1）：

* **R5 能力分域门面**：在保持单一 `RuntimeContract` 接缝前提下，按 `Scene` / `Camera` / `Interaction` / `Presentation` / `Animation` / `Export` 6 个正交子接口组合组织，遏制 `ThreeRuntime` 无序膨胀。
* **R4 唯一装配根 & 逻辑场景图**：
  * `assembly.ts` 是唯一的 Rig 构造顺序声明处（`lighting → renderer → environment → camera → renderLoop → picker → animation → morph → batcher+resources → objectStore → display/explode/shadow → gizmo`）。
  * **逻辑身份与绘制提交解耦**：`ObjectStore` 永远保留逐对象 `Object3D`（拾取、包围盒、导出、撤销均以此为准）；同构对象经 `InstancingRig` 吸收进空间分块 `InstancedMesh`（≤256 实例/块，原 Mesh 退居 `BATCH_PROXY_LAYER`）；单静态资产经 `asset-merge.ts` 一次性合并；占位体经 `SharedResourcePool` 按内容签名共享。
* **R3 正交功能 Rigs**：划分为 4 个正交组（G1 基础舞台、G2 场景资产、G3 视口覆盖、G4 交互运动），同组不互持引用，跨组通信仅通过装配根注入窄回调。覆盖组坚持**零破坏性原则**（如 `SelectionHighlight` 用独立 `BoxHelper`，不改原始材质；`DisplayRig` 穿透合批且退出 100% 还原）。
* **R2 统一脏位 + 单一六阶段帧管线**：全渲染层收拢为 **1 个 rAF 所有者**，所有视觉 setter 只做 `invalidate(DirtyBits)`（同帧自动合批为 1 次绘制），严格按序执行：
  1. `Phase 1 [Camera & Input]`：互斥相机驱动器步进（手势 > 缓动 > 转台/阻尼）
  2. `Phase 2 [Simulation]`：AnimationMixer → Morph 通道锁定同步 → `onFrame(info)`
  3. `Phase 3 [Scene & Batch Sync]`：变换传播 → `InstancingRig.sync()` 局部矩阵上传
  4. `Phase 4 [Derived Passes]`：按需推导 `near/far` → ContactShadow 重烘焙 → `BoxHelper` 同步
  5. `Phase 5 [GPU Draw]`：单次 `renderer.render(scene, camera)`（带重入锁 + 预留后处理 `RenderPassExecutor` 替换位）
  6. `Phase 6 [Post-Frame & Park]`：仅相机真移动发采样事件；无持续任务立即停泵（空闲 0 CPU / 0 GPU）
* **R1 渲染后端 HAL 与生命周期**：
  * 极窄 `RendererHandle` 屏蔽 `WebGLRenderer`、`WebGPURenderer`（支持 `await ThreeRuntime.create()` 异步 `init()`）与测试桩；
  * 显式能力降级上报 `capability-degraded`（`webgpu` / `ibl` / `contact-shadow`）；
  * 补齐 `webglcontextlost` / `webglcontextrestored` 恢复闭环；
  * 严格按构造逆序执行 `flushDisposers()`，满足 `unload-zero` 门禁。

### 2.4 L2 存储层（Storage：文档控制面与大文件数据面分离）

严格恪守 **SDK 零宿主 I/O** 原则，存储层分为 **SDK 侧极薄接缝** + **宿主侧四级存储引擎**：

* **双平面分离**：
  * **控制面（IndexedDB）**：仅存轻量结构化记录（`documents` 草稿与修订号、`asset_index` 内容哈希与 LRU 元数据、`bundle_manifest` 多文件映射、`sync_outbox` 离线保存队列）。
  * **数据面（OPFS）**：仅存百 MB ~ GB 级不可变二进制块，采用内容寻址目录 `/cas/<aa>/<sha256>` + 写入隔离区 `/tmp/<tx>.part`。
* **大文件 OPFS 四大机制**：
  1. **流式 2PC 写入**：Dedicated Worker 内通过 `FileSystemSyncAccessHandle` 边拉 `fetch().body` 边分片落 `/tmp/*.part`（峰值堆内存 < 10MB），写完 `flush + 哈希校验 + 原子 move` 入 `/cas/` 再提交 IDB `state="ready"`；启动空闲期自动执行 GC Sweep 清理孤儿临时片。
  2. **零拷贝读取**：主线程 `fileHandle.getFile()` 获取磁盘背书的 `File` 句柄（不进 JS 堆），标准格式走 `Blob URL` 喂给加载器，超大 BIM/分块资产支持 `file.slice()` / `accessHandle.read(buf, { at })` 随机 Range 分块读。
  3. **Web Locks 跨页签并发与安全淘汰**：写操作持 `exclusive` 写锁防重复下载；渲染使用期持 `shared` 读租约（`opfs:lease:<hash>`，页签崩溃自动释放）；LRU 淘汰先试探性 `ifAvailable: true` 抢独占租约，正在被任意页签渲染的资产绝不误删。
  4. **四级能力降级**：`OPFS SyncAccessHandle` → `OPFS createWritable` → `小文件 IDB/CacheStorage` → `Noop 直连透传`（配合 `StorageManager.estimate()` 双水位 80%→65% LRU 淘汰与 `QuotaExceededError` 自动降级）。
* **多文件包持久化**：将 `.gltf + .bin + textures` 各文件按哈希入 `/cas/`，IDB 记录 `BundleManifest`，离线重开时按需重组 `FileBundle`。
* **SDK 生命周期接缝补齐**：让 `AssetResolver.resolve()` 向后兼容支持返回 `{ url, formatHint?, release?() }`，与 `AssetCache` 引用计数归零联动释放 `Blob URL` 与 OPFS 读租约。

### 2.5 L1 底层基础层（Foundation / Infrastructure）

零业务、零 DOM、零 GPU 的稳定内核：
* **数据契约**：Zod 严格 Schema（`schema.ts`）+ 只增可选字段的迁移链（`migrations.ts`）+ O(N) 层级校验（`hierarchy.ts`）。
* **通用原语**：`CommandHistory`（`mergeWith` 窗口合并）、`TypedEventBus`、`DisposerStack`、封闭 `SceneErrorCode`、通用异步竞态守卫 `LatestTaskGuard`。
* **纯数学与空间算法**：`attribute-math.ts`、空间分块布局 `instancing/layout.ts`、四叉树碰撞 `quadtree.ts`。
* **架构免疫系统**：`check-boundaries.mjs`（B1/B2/B3 静态扫描）、`FakeRuntime` 无头单测、视觉回归、性能与 `unload-zero` 断言、`test:release`、`test:pack`。

---

## 三、基于当前代码库实测的改进点清单（Entropy Audit）

以下 10 项改进点均来自当前仓库（`0.9.0`）的实测代码审计，按优先级排序：

| 编号 | 改进点 | 所属层 | 代码库实证（现状熵源） | 熵增后果 | 目标形态 | API 兼容性 |
|---|---|---|---|---|---|---|
| **A1** | 公开导出面对称性收口 | L1/L4 | [index.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/index.ts#L88) 导出 `TransformCommand`，但未导出 `BatchTransformCommand`（[TODOS.md](../TODOS.md) §二已标记） | 宿主无法直接构造/类型判定批量变换命令，1.0 冻结前接口不对称 | 补齐 `.` 入口对称导出并补 `API.md` 与 `pack-smoke` 验证 | 纯增量，100% 兼容 |
| **A2** | `RuntimeContract` 按能力域组合分拆 | L3 | [runtime-contract.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/runtime/runtime-contract.ts) 为 588 行单一大接口（60+ 成员），[three-runtime.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/three/three-runtime.ts) 1 752 行 | 新能力横向平铺，自研运行时难以判断实现哪组可选能力 | 拆为 6 个正交子接口再由 `RuntimeContract extends ...` 聚合 | 类型等价，100% 兼容 |
| **A3** | 统一帧调度与脏位合并（消灭多 rAF & 手动 `#render()`） | L3 | 实测 [camera-rig.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/three/viewer/camera-rig.ts) 仍自带 **3 处独立 rAF**（`settleTick` L230/238、`easeTick` L370/392、`tick` L415/422）；[three-runtime.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/three/three-runtime.ts) 散落 **39 处手动 `this.#render()`** | 多 rAF 同帧踩踏、同 tick 多属性设置触发多次同步绘制、新增 setter 极易漏重绘 | 合并为单一 `FrameScheduler` + `DirtyMask` 合并调度，按 6 阶段管线出帧 | 内部重构，行为更优（需校验同步渲染单测） |
| **A4** | 补齐 `webglcontextlost` / `restored` 恢复闭环 | L3 | 实测 `packages/scene-editor/src/three/` 全局 **0 处** `webglcontextlost` 监听 | 移动端切后台/多 WebGL 上下文超限/GPU 驱动重置后画布永久黑屏且无告警 | 监听 lost 停帧并上报事件，restored 自动重建 PMREM/Shadow 并补帧 | 纯增量，100% 兼容 |
| **A5** | `AssetResolver` 补齐租约释放与 `AbortSignal` | L2 | [resolver-asset-loader.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/assets/resolver-asset-loader.ts#L15-L17) `resolve()` 仅返回 `Promise<string \| URL>`，无释放钩子与取消信号 | 接入 OPFS 零拷贝 `Blob URL` 时无法在 `AssetCache.release()` 归零时回收 URL 与 Web Lock 租约 | 扩展返回联合类型 `string \| URL \| ResolvedAssetHandle` 并透传 `signal` | 联合类型扩展，100% 兼容 |
| **A6** | 宿主侧 OPFS + IDB 大文件离线存储引擎 | L2 | 当前仅有内存级 [file-bundle.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/assets/file-bundle.ts) 与运行时 [asset-cache.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/assets/asset-cache.ts)，大文件每次刷新重下且高堆内存峰值 | 百 MB 级模型/BIM 冷启动慢、离线不可用、易 OOM | 宿主侧实现 CAS OPFS + IDB 索引 + Worker 流式 2PC + Web Locks LRU 引擎 | 纯新增（SDK 外侧，零 SDK 包体增长） |
| **A7** | `<scene-editor>` 集中会话门禁与快捷键所有权配置 | L4 | [scene-editor-element.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/element/scene-editor-element.ts)（2 309 行）散落 **26+ 处** `#exporting` 检查；宿主靠 `window` capture 抢 `Ctrl+Z` 防元素双触发 | 每加一个写 API 易漏锁保护；键盘冲突靠隐式事件阶段暗规则维系 | 抽离 `SessionGate` 统一断言状态矩阵；暴露键盘委托开关消除 capture 硬抢 | 向后兼容（默认行为不变） |
| **A8** | Playground 四象限状态分离与统一事务时间线 | L4/L5 | [viewer-state.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/apps/playground/src/studio/viewer/viewer-state.ts) 混装 Q1+Q2+Q4；[history-coordinator.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/apps/playground/src/studio/viewer/history-coordinator.ts) 靠 `performance.now()` + `#redoOrder` 拼三套栈 | 新增状态字段需同步改多处特判，多栈边界脆弱 | 拆离 Q1 副本，仅留 Q2 `SessionStore`；三栈收敛为单一 `UnifiedHistoryTimeline` | 仅限 Playground，零 SDK 影响 |
| **A9** | 抽象通用异步竞态原语 `LatestTaskGuard` | L1 | 环境加载、模型加载、楼层切换（`#switchToken`）各自手写递增 token / 取消判断 | 重复样板且易漏处理异常分支导致旧请求覆写新状态 | 在 `runtime/` 提供轻量 `LatestTaskGuard`（支持 token + `AbortController`） | 内部原语，零破坏 |
| **A10** | 将静态边界守卫扩展到 `apps/playground` | L1 | [check-boundaries.mjs](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/scripts/check-boundaries.mjs) 目前仅守护 `packages/scene-editor/src`（85 文件 / 0 环） | 宿主业务页面增多后容易出现 `ui/panels` 直引 `three` 或 `vent/graph` 反向耦合 `vent/bim` | 复用脚本新增宿主边界规则集（如禁止 `studio/ui` 静态 import `three`、`vent/graph` 零 `three`/零 `bim`） | 仅 CI/脚本增强 |

---

## 四、核心改进项的具体技术设计

### D1：`RuntimeContract` 能力分域组合（对应 A1 / A2）

不拆包、不改方法名、不破任何既有实现，仅在 [runtime-contract.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/runtime/runtime-contract.ts) 内部建立 6 个正交子接口：

```ts
export interface SceneRuntimePort {
  loadDocument(doc: SceneDocument): Promise<void>;
  applyTransform(id: string, t: Transform): void;
  addObject?(dto: SceneObjectDTO): void | Promise<void>;
  removeObject?(id: string): void;
  reparent?(id: string, parentId: string | undefined): void;
  setMaterial?(id: string, material: MaterialDTO | undefined): void;
  registerObjectFactory?(name: string, factory: ObjectFactory): () => void;
  dimensions?(): { width: number; height: number; depth: number };
}

export interface CameraRuntimePort {
  getViewState(): ViewState;
  applyViewState(view: ViewState): void;
  setLiveViewEvents?(enabled: boolean): void;
  setCameraControls?(options: CameraControlsOptions): void;
  setAutoRotate?(options: AutoRotateOptions | null): void;
  smoothViewTo?(view: ViewState["camera"], decayMs: number): void;
  jumpCameraToGoal?(): void;
  resetTurntableRotation?(theta?: number): void;
  autoFrame?(): void;
  frameViewer?(): void;
  readonly cameras?: string[];
  readonly cameraName?: string | null;
  setCameraByName?(name: string | null): boolean;
  projectPoint?(point: readonly [number, number, number]): { x: number; y: number; z?: number; visible: boolean };
  projectHotspot?(point: readonly [number, number, number], normal: readonly [number, number, number]): {
    x: number; y: number; z?: number; visible: boolean; facingCamera: boolean;
  };
  positionAndNormalFromPoint?(clientX: number, clientY: number): {
    position: [number, number, number]; normal: [number, number, number];
  } | null;
}

export interface InteractionRuntimePort { /* select / pick / gizmo space & snap / interactive / touchAction */ }
export interface PresentationRuntimePort { /* toneMapping / exposure / displayMode / explode / env / skybox / variant / instancing */ }
export interface AnimationRuntimePort { /* animations / play / blend / pause / scrub / morph / onFrame / setRenderingPaused */ }
export interface ExportRuntimePort { /* toDataURL / toBlob / exportScene / exportDocument */ }

/** 唯一渲染接缝保持完全等价的对外签名 */
export interface RuntimeContract
  extends SceneRuntimePort,
    CameraRuntimePort,
    InteractionRuntimePort,
    PresentationRuntimePort,
    AnimationRuntimePort,
    ExportRuntimePort {
  flushDisposers(): void;
  readonly events: RuntimeEventBus;
  readonly renderer?: unknown;
  readonly rendererBackend?: "webgl" | "webgpu" | "unknown";
}
```

* **配套 A1**：在 [index.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/index.ts) 补齐 `BatchTransformCommand` 导出（及类型 `BatchTransformItem`），同步更新 `API.md`。

---

### D2：统一脏位帧调度器与 WebGL 上下文恢复（对应 A3 / A4）

#### 1. `FrameScheduler` 取代多 rAF + 39 处 `#render()`
将 [camera-rig.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/three/viewer/camera-rig.ts) 的 3 个内部 rAF 改为实现 `step(info: FrameInfo): boolean`（返回“是否仍需下一帧”），由 [frame-loop.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/three/viewer/frame-loop.ts) 演进出的 `FrameScheduler` 统一驱动：

```ts
export const enum RenderDirty {
  None = 0,
  Visual = 1 << 0,      // 材质/变体/曝光/着色/环境等视觉变化
  Transform = 1 << 1,   // 对象变换 → 需触发 batcher.sync() & BoxHelper 同步
  Camera = 1 << 2,      // 相机移动 → 需重算 near/far & 发射 camera-change
  Bounds = 1 << 3,      // 场景包围盒变化 → 需重算 near/far & ContactShadow 烘焙
  All = Visual | Transform | Camera | Bounds,
}

export interface FrameScheduler {
  /** 标记脏位；默认合并到下一帧/微任务，sync=true 用于 toBlob/单测同步出帧 */
  invalidate(mask: RenderDirty, options?: { sync?: boolean }): void;
  /** 注册持续帧步进器（camera-rig / animation-rig），返回 true 表示下一帧继续运行 */
  registerTicker(name: string, step: (info: FrameInfo) => boolean): () => void;
  /** 宿主 onFrame 订阅 */
  subscribeFrame(cb: FrameCallback): () => void;
  setPaused(paused: boolean): void;
  dispose(): void;
}
```

* **向后兼容关键细节**：
  * 截图（`toDataURL` / `toBlob`）、`render(force=true)`、以及在无 rAF 的 Node 单测环境下，`invalidate(mask, { sync: true })` 或检测到 `typeof requestAnimationFrame !== "function"` 时立即同步冲刷 6 阶段管线，确保现有 559 个单测与像素 E2E 零回退。
  * 同一 tick 连续调 5 个属性 setter → 只累计位掩码，合并为 **1 次 GPU draw**。

#### 2. WebGL Context Lost / Restored 恢复机制
在 `ThreeRuntime` 构造（当 `renderer.isWebGLRenderer === true` 且 canvas 可监听事件时）注册生命周期回调并挂入 disposer：
* `webglcontextlost`：`event.preventDefault()` → `scheduler.setPaused(true)` → 派发 `capability-degraded`（或在封闭错误码中记录上下文丢失状态，不崩溃进程）。
* `webglcontextrestored`：调用 `environment.rebuild()`（重跑 PMREM）、`contactShadow.invalidate()`、`batcher?.markAllDirty()` → `scheduler.setPaused(false)` → `scheduler.invalidate(RenderDirty.All)` 强制重绘一帧。

---

### D3：`AssetResolver` 租约扩展与宿主 OPFS 大文件引擎（对应 A5 / A6）

#### 1. SDK 侧极薄接缝扩展（A5）
在 [resolver-asset-loader.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/assets/resolver-asset-loader.ts) 与 [asset-cache.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/assets/asset-cache.ts) 做极小向后兼容扩展：

```ts
export interface ResolvedAssetHandle {
  readonly url: string | URL;
  readonly formatHint?: string;
  /** AssetCache refCount 归零或加载失败时调用（幂等） */
  release?(): void;
}

export interface AssetResolveContext {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: { loaded: number; total: number }) => void;
}

export interface AssetResolver {
  resolve(
    assetId: string,
    context?: AssetResolveContext,
  ): Promise<string | URL | ResolvedAssetHandle>;
}
```

* `loadResolvedAsset` 内：若 `resolve()` 返回 `ResolvedAssetHandle`：
  * 加载/解析阶段抛错 → `catch` 中立即调用 `handle.release?.()`；
  * 加载成功 → 将 `handle.release?.()` 挂进 `LoadedAsset.dispose()`，由 `AssetCache.release()` 归零时确定性释放。

#### 2. 宿主侧 OPFS 大文件存储引擎（A6，建议置于宿主 `storage/` 目录，不进 SDK 核心包）

```text
apps/playground/src/storage/（或独立宿主包）
  ├── storage-port.ts       # AssetStorage / DocumentDraftStore 接口与降级探测
  ├── idb-meta.ts           # IndexedDB：documents / asset_index / bundle_manifest / sync_outbox
  ├── opfs-worker.ts        # Dedicated Worker：SyncAccessHandle 流式分片写入 + SHA-256 + 原子 move
  ├── opfs-client.ts        # 主线程代理：Worker RPC + FileHandle.getFile() 零拷贝读 + Web Locks 租约
  ├── quota-lru.ts          # StorageManager.estimate() 双水位（80%→65%）+ 启动孤儿 GC Sweep
  └── opfs-asset-resolver.ts # 实现 SDK 的 AssetResolver，输出带 release() 的 ResolvedAssetHandle
```

核心时序（以首次打开 300MB GLB 为例）：
1. `opfsAssetResolver.resolve("model-300m.glb")` 查 IDB `asset_index`：
   * **命中（`state === "ready"`）**：申请 Web Lock `shared` 租约 `"opfs:lease:<hash>"` → 更新 `lastAccessAt` → `fileHandle.getFile()` → `URL.createObjectURL(file)` → 返回 `{ url, formatHint: "glb", release }`（耗时 ~20ms，堆内存近似 0）。
   * **未命中**：申请 `exclusive` 写锁 `"opfs:write:<hash>"`（防多页签重复拉取）→ 触发 Worker 流式 `fetch().body` 分片写 `/tmp/<tx>.part`（支持 `Range` 续传与 `onProgress`）→ 校验哈希 → 原子 `move` 至 `/cas/<aa>/<hash>` → 写 IDB `ready` → 释放写锁并转为 `shared` 读租约返回。
2. 当用户切换模型或卸载页面：`AssetCache.release()` 归零 → 释放 GPU Buffer + 调用 `handle.release()` → `URL.revokeObjectURL()` + 释放 `shared` 租约 → 磁盘文件保留供下次秒开。

---

### D4：元素层集中门禁与快捷键委托（对应 A7）

在 `packages/scene-editor/src/element/` 新增轻量模块 `session-gate.ts`（零 DOM、可独立单测）：

```ts
export type SessionPhase = "booting" | "viewing" | "editing" | "exporting" | "disposed";

export type GateCapability =
  | "navigate"       // 相机/播放
  | "preview"        // display-mode / explode / exposure / variant
  | "edit"           // 选/拖/增删/改材质/命令撤销
  | "persist-view"   // setViewState
  | "load"           // loadDocument / loadFiles / applyRemote
  | "export";        // exportDocument / toBlob

export interface SessionGate {
  readonly phase: SessionPhase;
  can(cap: GateCapability): boolean;
  /** 不允许时抛规范化的 SceneEditorError(SceneErrorCode.Lifecycle) */
  assert(cap: GateCapability, action: string): void;
  setMode(mode: "viewer" | "editor"): void;
  setExporting(active: boolean): void;
  markReady(): void;
  markDisposed(): void;
}
```

* 替换 [scene-editor-element.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/packages/scene-editor/src/element/scene-editor-element.ts) 中散落的 26+ 处 `#exporting` 与 `#mode` 判别。
* 新增可选属性/开关 `keyboard-shortcuts="auto | none"`（默认 `"auto"` 保持 100% 兼容）：当宿主（如 Studio）接管全局快捷键与统一撤销时，显式设为 `"none"`，彻底废除 `window` capture 阶段抢 `Ctrl+Z` 的脆弱做法。

---

### D5：宿主四象限状态分离与 `UnifiedHistoryTimeline`（对应 A8）

在 `apps/playground/src/studio/` 中做示范级去熵重构：
1. **剥离 Q1 副本**：从 [viewer-state.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/apps/playground/src/studio/viewer/viewer-state.ts) 移除文档字段（`background`、`grid`、`iblIntensity`、`lighting`），相关面板直接读 `el.getViewState()` 并派发 `el.setViewState()`，删除 `syncFromDocument()` 同步胶水；仅保留纯 Q2 预览状态（`display`、`explode`、`skeleton`、`exposure`、`toneMapping`、`shadowIntensity`、`shadowSoftness`、`followCamera`）。
2. **统一事务时间线**：用 `UnifiedHistoryTimeline` 替换 [history-coordinator.ts](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/apps/playground/src/studio/viewer/history-coordinator.ts) 中的三栈时间戳拼装：
   * SDK 文档命令提交时，向时间线推入一条 `{ scope: "document", undo: () => el.undo(), redo: () => el.redo() }` 代理事务；
   * 预览变更与相机 `view-change` 推入对应 `scope: "presentation" | "camera"` 事务（支持 `mergeKey` 400ms 合并窗口）；
   * 单一游标 `cursor` 驱动 `undo / redo`，`viewer` 模式下自动跳过 `scope === "document"` 事务。

---

### D6：`LatestTaskGuard` 与宿主边界守卫（对应 A9 / A10）

* **`LatestTaskGuard`**（放入 `packages/scene-editor/src/runtime/`）：封装递增代际号 + 可选 `AbortController`；调用 `begin()` 自动中止前序任务并返回 `{ token, signal, isCurrent() }`，统一治理 `EnvironmentRig`、资产加载、以及宿主楼层切换竞态。
* **宿主边界规则**（扩展 [check-boundaries.mjs](file:///c:/Data/200%20-%20Work/220%20-%20Now/scene-studio/scripts/check-boundaries.mjs) 支持 `--profile playground`）：
  * `P1`：`apps/playground/src/studio/ui/**` 严禁静态 import `three`；
  * `P2`：`apps/playground/src/vent/graph/**` 严禁 import `three` 或 `../bim/**`；
  * `P3`：`apps/playground/src/**` 严禁相对路径穿透 `../../packages/**`（强制走包名 `@scenio/scene-editor*`）；
  * `P4`：`apps/playground/src/**` 全图 0 循环依赖。

---

## 五、落地评估与分阶段实施路线图

### 5.1 改进项综合评估矩阵

> 风险等级沿用仓库规范：`L0` 只读/文档、`L1` 局部低风险/纯增量、`L2` 跨模块行为或运行时核心调整、`L3` 破坏性/不可逆操作（本方案 **0 项 L3**）。

| 编号 | 改进项 | 收益（去熵 ROI） | 工作量估算 | 风险等级 | 包体影响（gzip） | 必跑验证门禁 |
|---|---|---|---|---|---|---|
| **A1** | 补齐 `BatchTransformCommand` 导出 | 中（1.0 契约完整） | 0.5h | **L1** | +0.1 kB | `typecheck` / `test` / `test:release` / `test:pack` |
| **A2** | `RuntimeContract` 6 能力域组合分拆 | 高（长期可维护性） | 2h | **L1** | 0 B（纯类型） | `typecheck` / `test` / `test:boundaries` / `test:pack` |
| **A5** | `AssetResolver` 租约 + `AbortSignal` | 高（打通 OPFS 生命链） | 3h | **L1** | +0.2 kB | `typecheck` / `test`（补释放/取消单测） |
| **A10** | 边界守卫扩展至 `apps/playground` | 高（防宿主腐化） | 2h | **L1** | 0 B | `test:boundaries` |
| **A9** | `LatestTaskGuard` 异步竞态原语 | 中（消重复样板） | 2h | **L1** | +0.1 kB | `typecheck` / `test` |
| **A4** | WebGL Context Lost / Restored 恢复 | 高（线上稳定性） | 4h | **L1** | +0.3 kB | `typecheck` / `test`（模拟 lost/restored 单测） |
| **A7** | `<scene-editor>` 集中 `SessionGate` + 键盘开关 | 高（遏制元素类腐化） | 6h | **L2** | +0.2 kB | `test` / `test:e2e`（`critical-flows`/`viewer-mode`/`embed`） |
| **A3** | 统一 `FrameScheduler` + 脏位合并 | **极高**（根治多 rAF/漏帧） | 1–2d | **L2** | ~0 B（净减胶水） | 全量 `test` / `test:e2e` / `test:e2e:visual` / `test:perf` |
| **A8** | Playground 四象限状态 + 统一时间线 | 高（宿主示范标杆） | 1d | **L1** | 0 B（宿主侧） | `typecheck` / `test:e2e` / `test:e2e:visual` |
| **A6** | 宿主 OPFS + IDB 大文件离线缓存引擎 | **极高**（大场景刚需） | 3–4d | **L2** | 0 B（SDK 外侧） | 新增 OPFS/Mock Worker 单测 + 大文件 E2E + 配额降级测试 |

### 5.2 分阶段渐进式落地计划

建议按 **“先收口 1.0 公开契约 → 再稳固运行时核心 → 再示范宿主重构 → 最后落大文件存储引擎”** 四阶段推进，每阶段独立可合入、独立过全量门禁，避免大爆炸重构：

* **Phase 0：1.0 冻结前低风险收口（建议最先执行，约 1 天）**
  * 落地 **A1 + A2 + A5 + A10**。
  * **里程碑**：公开导出面完整、能力域边界清晰、OPFS 所需的 `ResolvedAssetHandle` 契约一次到位（避免 1.0 后再改公开签名）、宿主侧纳入静态边界门禁。
* **Phase 1：渲染与交互核心去熵（约 2–3 天）**
  * 落地 **A9 + A4 + A7 + A3**（建议 A9/A4/A7 先于 A3，最后集中攻克 `FrameScheduler` 并通过 `test:e2e:visual` 与 `test:perf` 验证零回归）。
  * **里程碑**：全 SDK 仅剩 1 个 rAF 所有者、同帧多属性自动合批绘制、WebGL 上下文丢失可自愈、元素层门禁收敛为一处。
* **Phase 2：宿主状态与撤销示范重构（约 1 天）**
  * 落地 **A8**。
  * **里程碑**：Playground 成为四象限状态分离与 `UnifiedHistoryTimeline` 的标准参考实现，消除三栈时间戳拼装与 capture 抢事件。
* **Phase 3：大文件 OPFS 离线缓存引擎落地（约 3–4 天）**
  * 基于 Phase 0 已就绪的 A5 契约，在宿主侧落地 **A6**（先支持单文件 GLB/HDR + Worker 流式 2PC + Web Locks 租约 + LRU 淘汰，再扩展多文件 `.gltf` Manifest 与 `vent/bim` Range 分块缓存）。
  * **里程碑**：百 MB 模型二次打开降至百毫秒内、下载峰值堆内存 < 10MB、多页签零锁冲突、隐私模式自动无感降级。

### 5.3 明确不做与回滚保障

* **坚守非目标（不引入新熵）**：本轮所有改进均**不引入 CRDT**、**不新增 SDK 第四导出入口**、**不把 OPFS/IDB/Fetch 塞进 `@scenio/scene-editor` 核心包**、**不改动 `SceneDocument` v6 Schema**。
* **可回滚性**：Phase 0–3 每阶段均为独立 PR 粒度，且所有公开接口改动（A1/A2/A5/A7）严格保持向后兼容；A3 帧调度器若遇到特殊视觉回归，可通过保留同步冲刷开关快速定位与回退。
