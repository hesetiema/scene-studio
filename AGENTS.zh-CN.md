# AGENTS.md（简体中文）

> English: [AGENTS.md](AGENTS.md)

给 AI 编码 agent 的仓库指南。本文件范围刻意收窄：**只写会静默出错的东西**——分层规则、不变式，
以及「看起来没问题、测试也绿，但其实是错的」那些坑。

**流程硬规则摘要（离线可用）**：完整流程规程以仓库 Wiki
[AI 开发规则（Agent 必读）](https://github.com/hesetiema/scene-studio/wiki/AI-%E5%BC%80%E5%8F%91%E8%A7%84%E5%88%99%EF%BC%88Agent-%E5%BF%85%E8%AF%BB%EF%BC%89)
为准（冲突时 Wiki > 本文件）。以下四条硬底线内联在此，防止沙箱/离线环境漏读：
- **读写分离**：纯调研/审计任务未获授权不改代码、不跑写入命令。
- **不可逆动作必须人工确认**：绝不擅自执行 `npm publish`、强推、破坏性 reset 或推发布 tag。
- **风险分级（L0–L3）**：修改公开 API、文档 schema、包 exports 或仓库不变式前先确认。
- **证据真实**：只汇报本会话实际执行并观测到的命令结果，未跑不得声称通过。

其余内容都在人读文档里，不要重复：

| 文档 | 语言 | 读它来了解 |
|---|---|---|
| [README.zh-CN.md](README.zh-CN.md) | 中文 | 产品是什么、两种使用形态、门禁表 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 中文 | 分层、24 条设计决策与其代价、实测基准、已知边界 |
| [docs/TOP_LEVEL_ARCHITECTURE.md](docs/TOP_LEVEL_ARCHITECTURE.md) | 中文 | 五层最小熵增顶层架构蓝图（Phase 0–3 / A1–A10） |
| [TODOS.md](TODOS.md) | 中文 | 已完成、待办、**明确非目标（§4）** |
| [CHANGELOG.md](CHANGELOG.md) | 英文 | 各版本变更记录 |
| [packages/scene-editor/API.md](packages/scene-editor/API.md) | 英文 | 全部公开符号 |
| [packages/scene-editor/llms.txt](packages/scene-editor/llms.txt) | 英文 | 下游 AI 精简接入速查与防幻觉规则 |
| [apps/playground/README.md](apps/playground/README.md) | 英文 | 参考宿主、模块地图、本地数据准备 |

---

## 这个仓库是什么

一套文档模型、一份运行时契约、三种形态：

- **查看器**（viewer）— `<scene-editor src="model.glb">`，纯属性驱动，无编辑态 UI
- **编辑器**（editor）— `<scene-editor>` + `loadDocument(doc)`：选择、gizmo、命令、撤销/重做
- **无头**（headless）— `createSceneEditor({ runtime })`，零 DOM

查看器**不是**第二条代码路径：它合成一份单对象文档（`createSrcDocument()`），走同一条
加载/选择/历史链路。差别只有一个字段：`mode`。

`packages/scene-editor` 是发布的 SDK；`apps/playground` 是消费者——它**只**通过包名
（`@scenio/scene-editor{,/element,/three}`，由 `apps/playground/tsconfig.json` 的 `paths` 接线）
引用 SDK。**永远不要**从 app 里伸手进 `../../packages/.../src`；那条缝就是包边界成立的前提。
不属于 SDK 的应用级代码放在 `apps/playground/src/` 下（`bim/` 加载、vent demo、perf bench）。

---

## 命令

Node 24+、pnpm 11+。在仓库根目录执行。

| 任务 | 命令 |
|---|---|
| 安装 | `pnpm install` |
| 全量类型检查 | `pnpm typecheck` |
| 单测（vitest） | `pnpm test` |
| 单个测试文件 | `pnpm --filter @scenio/scene-editor test test/core/document-schema.test.ts` |
| 导入边界检查 | `pnpm test:boundaries` |
| 全量构建 | `pnpm build` |
| E2E | `pnpm test:e2e` |
| 视觉回归 | `pnpm test:e2e:visual` |
| 性能门禁 | `pnpm test:perf` |
| 发布元数据一致性 | `pnpm test:release` |
| 产物消费冒烟 | `pnpm test:pack` |
| Playground 开发 | `pnpm --filter @scenio/playground dev` → <http://127.0.0.1:3000> |

交付前必须跑 `pnpm typecheck && pnpm test`。动了 `package.json` 的 exports、文档或版本号 →
再加 `pnpm test:release`。动了构建或公开面 → 再加 `pnpm test:pack`。

若 pnpm 以 `ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY` 中止，说明当前 `node_modules` 比
lockfile 旧、pnpm 想整目录清空重建。非交互 shell 下请绕过 pnpm 的依赖检查、直接调二进制
（`packages/scene-editor/node_modules/.bin/vitest run <file>`）；**不要**为了绕过去手删 `node_modules`。

---

## 不变式

破坏其中任何一条都是回归，不是重构。有对应检查的地方已标明。

1. **依赖方向单向。** `core` ← `runtime` ← {`element`, `three`}。SDK（`B1`–`B4`）与 Playground
   （`P1`–`P4`）全图循环数必须保持 **0** —— 实时统计以 `pnpm test:boundaries` 为准。`B4` 同时守卫
   无头 `.` 入口（`src/index.ts`）不得静态传递引用 `three`。`Transform` 位于
   `core/document/schema.ts`（`runtime/runtime-contract.ts` 做 re-export）。

2. **`core/` 与 `runtime/` 不得 import `three`。** 单测跑在 vitest `environment: "node"` +
   `FakeRuntime` 下，没有 GPU 也没有 DOM —— `core` 里出现 `three` 会让整套测试起不来。
   **那个失败本身就是告警**，不要靠换成 DOM 环境来「修好」它。

3. **`three` 包只在这两处被静态 import：** `src/three/*`（适配层）、`src/assets/*`（解码器装配 +
   glTF 加载）。它是 **peer** 依赖，在 `vite.config.ts` 里 external —— 永不打包进产物，永不加进
   `core`/`runtime`。`element/` 从不直接 import `three` 或其 addon：addon 只经懒加载 `import()`
   （范例如 `lazyGltfLoader()`）；元素的默认 runtime 经 `../three/three-runtime` 取得 —— 因此
   `./element` 入口**按设计**会在模块作用域静态拉入 three 适配层（以及 peer `three` 包）。
   无头 `.` 入口才是保证零 `three` 的那个（`B4`）。被许可的懒加载 addon 边由
   `pnpm test:boundaries` 实时列出。
   > BIM 加载原本在 `src/bim/`（4 个文件静态 import three），为了一个消费者把整个 SDK 拖进
   > FBX/Revit 依赖。0.7.0 起它迁到 `apps/playground/src/vent/bim/`。第 3 条由
   > `scripts/check-boundaries.mjs`（B1，`.` 入口另由 B4）实际把关。

4. **`RuntimeContract` 是唯一的渲染接缝。** 新增运行时能力 → 在接口上加**可选**成员
   （并在 `FakeRuntime` 里给兜底实现）。加必选成员会一次性打断所有自定义运行时和所有测试。

5. **显示态永不进文档。** 色调映射、曝光、阴影、`display-mode`、`explode`、相机环绕都是
   预览态；只有 `view`（相机/灯光/环境）持久化。文档 schema 现在是 **v6**，从 v3 起每次都
   只加可选字段或新节点类型 —— 加字段意味着 schema 升版 + `core/document/migrations.ts` 迁移
   + fixture 重写。不要为了发一个查看器特性而动它。

6. **SDK 不做任何宿主 I/O。** 保存 = `save-request` → 宿主 `PUT` → `markSaved(revision)`。
   revision 不匹配时暴露结构化冲突；SDK 从不自动合并。

7. **`src` 只在连接时读一次。** 之后再改是刻意的空操作（只发一次 `console.warn`）。
   这是被故意移除的能力 —— 见 TODOS.md §1「动态 `src` 能力已移除」。不要恢复它。

8. **包不附带任何 CSS，也没有样式表导出。** 元素是无样式自定义元素，尺寸是宿主的责任。
   不要重新引入 `:host` 规则 —— 元素用的是 light DOM。

9. **一个包、三个入口**（`.`、`./element`、`./three`）。不拆包、不做插件面板槽位、
   不做 CRDT —— 三者都是 TODOS.md §4 里的明确非目标。公开面是刻意收窄的：只服务单一产品的
   领域加载代码放进 `apps/`，不要为它开新子路径。

10. **按需渲染由统一 `FrameLoop` + `RenderDirty` 驱动。** `ThreeRuntime` 通过 `FrameLoop` 与
    `RenderDirty` 合并调度绘制（仅在动画播放、`onFrame` 有订阅者或 `cameraRig.needsFrame` 时运行
    rAF）；任何改变画布内容的 setter 都必须请求一帧（`this.#render()`），`e2e/variants.spec.ts`
    按像素守卫 `setVariant`。
11. **Phase 0–3 可靠性接缝：**
    - `SessionGate`（`element/session-gate.ts`）是编辑/查看/导出状态与 `keyboard-shortcuts="auto|none"` 的唯一门控。
    - `LatestTaskGuard`（`runtime/latest-task-guard.ts`）用于异步竞态（last-call-wins，如 `EnvironmentRig`）。
    - `AssetResolver` 支持 `ResolvedAssetHandle`（`{ url, formatHint?, release?() }`），销毁/失败/中止时必须幂等调用 `release()`。
    - 宿主离线缓存（`apps/playground/src/studio/storage/` OPFS + IDB）严格留在宿主应用，不进 SDK。

---

## 新增公开 exports 子路径 —— 四处，缺一不可

1. `packages/scene-editor/package.json` → `exports`（`types` + `import`）
2. `packages/scene-editor/vite.config.ts` → `build.lib.entry`
3. `apps/playground/tsconfig.json` → `compilerOptions.paths`
4. `scripts/pack-smoke.mjs` → `required` 数组 —— 需要 `dist/<name>.js` **以及** `tsc`
   实际产出的 `.d.ts` 路径。`tsc` 保留 `src/` 目录结构，vite 会把 js 文件名拍平：
   设在 `src/three/index.ts` 的入口会产出 `dist/three-entry.js` + `dist/three/entry.d.ts`。
   别按命名类推，直接看 `dist/` 真实产物。

漏第 4 处只在 CI 的 `test:pack` 报错；漏第 3 处则 playground 的类型检查会解析到过期的 `dist`。

---

## 新代码落在哪

| 要写的是… | 落在 | 注意 |
|---|---|---|
| 文档结构、迁移、校验 | `core/document/` | 纯数据。无 DOM、无 three |
| 一个编辑操作 | `core/commands/` | 一命令一文件；**必须**实现 `mergeWith`，否则拖一次滑块能塞满撤销栈 |
| 事件、错误码 | `core/events/` | 错误码是封闭集合，加一个是公开 API 变更 |
| 状态机、选择、插件宿主 | `runtime/` | 零 DOM、零 three；必须能在 `FakeRuntime` 上跑 |
| 一项新的运行时能力 | `runtime/runtime-contract.ts` **+** `runtime/fake-runtime.ts` **+** `three/three-runtime.ts` | 要么三处都写，要么都不写 |
| 资产加载、解码器装配 | `assets/` | |
| 任何 three.js 相关：rig、拾取、导出 | `three/` | `three/viewer/` 下一个关注点一个 `*-rig.ts`；创建顺序与跨 rig 连线在 `three/assembly.ts` |
| DOM 属性、slot、生命周期、无障碍 | `element/` | element + `slot-chrome` + `viewer-attributes` + `attribute-math` + `session-gate` + 三个小助手（`register`、`src-document`、`download`） |
| BIM / FBX / Revit 加载、轮廓几何 | `apps/playground/src/vent/bim/` | 刻意留在应用层：单一消费者（`vent/main.ts`），零 SDK 暴露 |
| 宿主 UI、面板、URL 参数、OPFS 缓存 | `apps/playground/src/` | 永远不是改 SDK 的理由 |

---

## 约定

- **TypeScript 严格且挑剔。** `noUncheckedIndexedAccess`（下标访问得到 `T | undefined`）、
  `exactOptionalPropertyTypes`（不能给可选键赋 `undefined`）、`verbatimModuleSyntax`
  （纯类型 import **必须**写 `import type`）。
- **语言：** 标识符、代码注释、commit message 一律**英文**（`src/` 里 601 行英文注释 vs 3 行中文）。
  `docs/ARCHITECTURE.md` 与 `TODOS.md` 是中文。面向用户的文档成对发布（`.md` / `.zh-CN.md`）。
- **Commit：** `type(scope): subject` —— `feat(viewer): …`、`fix(bim): …`、`docs(element): …`、
  `refactor: …`。按日志既有风格写。
- **单测：** vitest、`test/**/*.test.ts`、node 环境、无 DOM。断言公开契约，不断言私有 `#方法`。
  元素行为通过 happy-dom + 公开 API 验证。
- **E2E：** Playwright。**用 `127.0.0.1`，不要用 `localhost`** —— dev server 只绑 IPv4。
- **视觉基线：** 仅 canvas、SwiftShader、1% 容差。用
  `pnpm test:e2e:visual --update-snapshots` 刷新并提交 PNG。
- **`@scenio` 是已在用的 scope**（`0.9.0` 为仓库版本；线上 `latest` 以 `npm view @scenio/scene-editor dist-tags`
  为准）。**绝不要自己执行 `npm publish`** —— 它不可
  撤销且对外可见，必须先问持有凭据的人。发版本身是自动的：推一个与包版本号相同的 tag，
  `publish.yml` 就会发布，认证走 **npm 信任发布（OIDC）**。仓库里没有任何 npm token，
  也没有 OTP 人工步骤；信任关系在 npmjs.com 上绑定到「本仓库 + 该 workflow 文件名」。
  绑定缺失时 workflow 会带提示失败，而不会退回 token —— 何况 granular token 也做不完这件事，
  `npm stage approve` 需要人工 TOTP 码。探针若报 `404 OIDC token exchange error - package not found`，
  意思是 npm 侧的信任发布配置没匹配上这些 claims（**不是**包不存在），而且 npm 保存配置时不校验字段；
  job 日志要 admin 权限才能读，所以 workflow 把诊断写进 `::notice::` / `::error::` 注解 ——
  这是 agent 匿名可读的唯一通道。版本号变更走 `test:release`。

---

## 已经付过代价的坑

- **永远不要提交数据快照。** `apps/playground/public/data/` 与 `public/bim/` 被刻意 gitignore ——
  那是含内部标识（楼栋/楼层 ID）的真实客户几何。缺这些文件时 demo 渲染「无本地数据」提示卡，
  那**就是**干净 clone 的正确状态。
- **不要为查看器特性新增第二条渲染路径。** 若某特性在查看器里要有不同表现，它属于
  `mode` / `interactive: false` 之后，不属于一个新的 `if (isViewer)`。
- **`instancing` 与拾取相互影响。** 合批代理被移到 layer 1（`BATCH_PROXY_LAYER`，由
  `three/viewer/instancing/fingerprint.ts` 导出），主相机不渲染它 —— 所以任何全场景 raycast 都必须
  `layers.enableAll()`。`picker.ts` 就是这么干的；照抄它，不要自己手搓 `Raycaster`。
- **`markDirty` 必须遍历子树。** 拖动一个 group 要让刷新到达合批子对象，否则批次会落后于父节点。
- **`setExplode(0)` 必须短路。** 装载时重新断言该属性曾触发基线全量重建，把首帧时间翻倍。
- **不要给色调映射加 `material.needsUpdate` 遍历** —— three r186+ 的程序缓存键已包含 `toneMapping`。

---

## 已知弱点（已知且接受 —— 没人要求就别去「改进」）

- `element/scene-editor-element.ts` 是一个刻意保留的大聚合类（加载编排、解码器装配、模式投影、
  DOM 契约本身）。已有四个助手外置 —— 新代码请落到对应模块，不要加回 element：
  `slot-chrome.ts`、`viewer-attributes.ts`、`attribute-math.ts`、`session-gate.ts`。
  **connect 装配已拆成七个命名阶段** —— `#mountCanvas` → `#createRuntime` → `#pushInitialState`
  → `#wireInput` → `#wireViewport` → `#forwardFacadeEvents` → `#publishReady`。
  **新接线放进它所属的阶段，绝不要把 `#init` 养回巨石方法。**
  `#forwardFacadeEvents` 是一张扁平转发表，刻意不拆 —— 不要为了行数去切它。
  **新增一个 viewer 属性 = `viewer-attributes.ts` 里加一个方法 + `attributeChangedCallback` 里加一行。**
  **不要**外置加载流水线或公开转发层 —— 两者都没有干净的接缝。
- `three/three-runtime.ts` 是 `RuntimeContract` 实现 + 一层扁平转发，按 9 个分节组织
  （Engine seams / RuntimeContract / Viewer-side extras / Selection / Variants /
  Embedded cameras / Morph / Animation / Internals）。转发层刻意扁平 —— 不要为了行数去切它。
- **装配在 `three/assembly.ts`**（`createRigSet`）。创建顺序是有约束的，且只在这一处可审：
  lighting → renderer → environment → camera rig → render loop → picker → animation → morph →
  batcher + resources → object store → display / explode / contact shadow → gizmo。
  **新增一个 rig = 这里加一段 + `RigSet` 加一个字段 + 构造函数加一行赋值。**
  装配的 options 用结构化子集 `AssemblyOptions`，不反向 import runtime —— 那会构成循环（B3）。
- `three/viewer/` 21 个单职责模块，其中 **10 个 `create*Rig` 工厂**（animation、camera、
  contact shadow、display、environment、explode、gizmo、instancing、lighting、morph；
  `contact-shadow.ts` 是第 10 个实现，只是文件名没带 `-rig`），外加 `object-store`、
  `render-loop`、`frame-loop`、`framing`、`shared-resources`。合批器的三个部件在旁边的 `three/viewer/instancing/`：
  `fingerprint.ts`（什么算同内容、什么允许合批）、`chunks.ts`（单个 `InstancedMesh` 的槽位/扩容/销毁）、
  `layout.ts`（纯函数空间排序）。
- `apps/playground/src/vent/bim/`（770 行：Revit 楼层加载、FBX、轮廓网格、单位换算）是**服务于单一
  产品**的领域加载代码。它原本住在 SDK 里、占一个公开的 `./bim` 子路径，消费者只有
  `apps/playground/src/vent/main.ts`；0.7.0 把它搬到这里，公开面收敛成三个入口。它**不在**
  npm 包里、**没有**单测，只靠 playground 的 `tsc --noEmit` 与 `vite build` 兜着。
  不要把它的任何符号重新导出成包入口。
- **不变式 1–3 与 Playground 边界由 `scripts/check-boundaries.mjs` 把关**（`pnpm test:boundaries`），
  已接进 `pack-smoke` 与 `publish` 两个 CI job。它遍历 SDK（`B1`–`B4`）与 Playground（`P1`–`P4`），
  抓跨层泄漏、`index.ts` 静态拉 `three`、以及 `tsc` 漏掉的纯类型环。实时数字跑
  `pnpm test:boundaries` 看，不在文档里写死。

---

## 拿不准时

改公开类型、文档 schema，或上面任一不变式之前，先问。其余一切 —— 内部重构、测试、文档、
playground UI —— 直接做，然后跑门禁。
