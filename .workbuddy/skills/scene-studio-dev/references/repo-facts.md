# scene-studio 仓库事实（分层 · 不变式 · 陷阱）

改动涉及分层、跨模块引用、公开契约时读本文件。

> 本文件是仓库根 [`AGENTS.zh-CN.md`](../../../../AGENTS.zh-CN.md) 的**摘要**，供 skill 一处取用。
> 两者冲突时**以 `AGENTS.zh-CN.md` 为准**；改了不变式请同步改两处，并在 PR 说明里写明。

## 1. 分层与实测规模

| 层 | 目录 | 行数 | 依赖 three | 职责 |
|---|---|---|---|---|
| core | `src/core/` | 1 459 | 否 | 文档 schema、迁移、校验、层级、命令、历史、事件/错误码 |
| runtime | `src/runtime/` | 2 675 | 否 | facade、controller、选择、插件宿主、事件总线、`FakeRuntime` |
| element | `src/element/` | 4 121 | 经由 `three/` 适配层静态引用默认 runtime | 自定义元素：属性、slot、生命周期、模式、错误态、a11y |
| three | `src/three/` | 9 228 | 是 | `ThreeRuntime` + `assembly.ts`（装配/连线）+ `viewer/` 21 个单职责模块（10 个 `create*Rig`）+ `viewer/instancing/`（fingerprint / chunks / layout） |
| assets | `src/assets/` | 1 631 | 是 | 缓存（引用计数）、加载器、变体、解码器懒装配 |
| plugins | `src/plugins/` | 39 | 否 | 插件契约 |

> 行数会随改动漂移，只作量级参考；门禁数字一律跑 `pnpm test:boundaries` 取实时值。
实测：**87 文件 / 296 条静态内部边 / 0 循环 / 0 违规**。
另有 **25 条被许可的懒引用**（`import()` 形式的 three addon：DRACO/KTX2/Meshopt/GLTF/OBJ/STL/
HDR/EXR 加载器、OBJ/GLTF 导出器、RoomEnvironment、OrbitControls、TransformControls）。这些不进静态依赖图。

> 硬约束：**`three` 包的静态 import 只允许出现在 `three/`、`assets/`**。
> `element/` 从不直接 import `three` 或 addon（addon 只经懒加载，`lazyGltfLoader()` 是范例）；
> 但它的默认 runtime 经 `../three/three-runtime` 取得，所以 `./element` 入口按设计会静态拉入
> three 适配层（及 peer `three` 包）；只要无头 `.` 入口保持零 `three`（`B4`）。
> `core/` 与 `runtime/` 完全不碰 three —— 单测跑在 `environment: "node"`，一碰就整套起不来。

## 2. 十条不变式

1. **依赖方向单向**：`core` ← `runtime` ← {`element`, `three`}。循环数必须保持 0。
   `Transform` 已迁回 `core/document/schema.ts`，无残留反向边。
2. **`core/` 与 `runtime/` 不得 import three**。那个失败本身就是告警，别靠换 DOM 环境"修好"。
3. **three 只在两处静态 import**（`three/`、`assets/`）。它是 peer、在 `vite.config.ts` external，永不打包。
4. **`RuntimeContract` 是唯一渲染接缝**。新能力 = 新**可选**成员 + `FakeRuntime` 兜底。
   加必选成员会一次性打断所有自定义运行时和全部测试。
5. **显示态永不进文档**：色调映射、曝光、阴影、`display-mode`、`explode`、相机环绕都是预览态；
   只有 `view`（相机/灯光/环境）持久化。文档 schema 现为 **v6**（v3–v6 仅追加可选字段或节点类型），
   加字段 = 升版 + 迁移 + fixture 重写。
6. **SDK 不做宿主 I/O**：`save-request` → 宿主 PUT → `markSaved(revision)`；冲突给结构化三份文档，
   永不自动合并。
7. **`src` 只在连接时读一次**，之后修改是刻意空操作（一次 `console.warn`）。已按产品决策移除，别恢复。
8. **包不附带 CSS**，元素是 light DOM 无样式，尺寸由宿主负责。不要重新引入 `:host`。
9. **一个包三个入口**（`.`、`./element`、`./three`）。不拆包、无插件面板槽位、无 CRDT。
   只服务单一产品的领域加载代码放 `apps/`，不为它开新子路径。
10. **按需渲染，每个改变画面的 setter 都必须请求一帧**：`ThreeRuntime` 仅在 `#render()` 绘制，
    改变画布内容的 setter 必须以 `this.#render()` 收尾（`e2e/variants.spec.ts` 按像素把关）。

## 3. 新增公开 exports 子路径：四处缺一不可

1. `packages/scene-editor/package.json` → `exports`
2. `packages/scene-editor/vite.config.ts` → `build.lib.entry`
3. `apps/playground/tsconfig.json` → `compilerOptions.paths`
4. `scripts/pack-smoke.mjs` → `required`

第 4 处注意：`tsc` 保留 `src/` 目录结构，vite 会把 js 拍平 ——
设在 `src/three/index.ts` 的入口会产出 `dist/three-entry.js` + `dist/three/entry.d.ts`，
别按命名类推，直接看 `dist/` 真实产物。
漏第 4 处只在 CI 的 `test:pack` 报错；漏第 3 处则 playground 类型检查解析到过期 `dist`。

## 4. 已经付过代价的坑

- **数据快照永不入库**：`public/data/`、`public/bim/` 被刻意 gitignore（含真实客户几何与楼栋/楼层 ID）。
  缺文件时 demo 渲染「无本地数据」提示卡，那就是干净 clone 的正确状态。
- **不给查看器特性开第二条渲染路径**。
- **合批与拾取相互影响**：合批代理被移到 layer 1（`BATCH_PROXY_LAYER`，由
  `three/viewer/instancing/fingerprint.ts` 导出），主相机不渲染它 —— 任何全场景 raycast 必须
  `layers.enableAll()`。`picker.ts` 已处理，照抄，不要手搓 `Raycaster`。
- **`markDirty` 必须遍历子树**，否则拖动 group 时合批子对象不跟手。
- **`setExplode(0)` 必须短路**：装载时重新断言该属性曾触发基线全量重建，首帧时间翻倍。
- **不给色调映射加 `material.needsUpdate` 遍历**：three r186+ 程序缓存键已含 `toneMapping`。

## 5. 已知弱点（已知且接受，别顺手重构）

- `element/scene-editor-element.ts` 大型单 class 聚合：加载编排、解码器装配、模式投影，以及
  DOM 契约本身。**四个助手已外置**：`slot-chrome.ts`、`viewer-attributes.ts`、`attribute-math.ts`、
  `session-gate.ts` —— 新代码落到对应模块，不要加回 element。
  connect 装配已拆七阶段（`#mountCanvas` → `#createRuntime` → `#pushInitialState` →
  `#wireInput` → `#wireViewport` → `#forwardFacadeEvents` → `#publishReady`）——
  **新接线进对应阶段，别把 `#init` 养回长方法**。`#forwardFacadeEvents` 是扁平表，刻意不拆。
  新 viewer 属性 = `viewer-attributes.ts` 加一个方法 + `attributeChangedCallback` 一行。
  **验收口径**：单测要保持绿；不要外置加载流水线或公开转发层 —— 都没有干净接缝（属 L2，需先定验收标准）。
- `three/three-runtime.ts`（契约实现 + 3–5 行转发，9 个分节），装配已外置到
  `three/assembly.ts`（`createRigSet`）。剩下的是扁平转发层，**刻意不拆**。
- `three/viewer/instancing-rig.ts`，三个部件外置到 `three/viewer/instancing/`：
  `fingerprint.ts`（内容指纹 + 合批资格）、`chunks.ts`（`InstancedMesh` 槽位/扩容/销毁）、
  `layout.ts`（纯函数空间排序）。有特征测试兜底（`test/three/instancing-rig.test.ts`）。
- `three/viewer/object-store.ts`（文档树索引 + 代理生命周期 + 变体/覆盖），
  有特征测试兜底（`test/three/object-store.test.ts`）。
  **结论：不拆。** 它不在每帧路径上（`sync` 在 instancing 里，store 只在装载/命令时被调用），
  而每个可外置的簇只有 12–100 行（最大是 mounting ≈100 行），外置却要 3–5 个成员的 host
  接口（变体簇就要 `objects`/`assets`/`overrides`/`variantName` 四个共享状态），收益为负。
- `apps/playground/src/vent/bim/`（770 行：Revit 楼层、FBX、轮廓网格、单位换算）原本是 SDK 的公开
  `./bim` 入口，消费者只有 `apps/playground/src/vent/main.ts`。0.7.0 起搬出包（公开面=三个入口）。
  它不在 npm 包里、没有单测，只靠 playground 的 `tsc --noEmit` + `vite build` 兜着；
  契约说明随代码走：`apps/playground/src/vent/bim/README.md`。（同目录下的 `vent/graph/` 已在
  `apps/playground/test/vent-graph/` 补齐 5 文件 / 55 条单测。）
- **import 边界门禁已接入**：`pnpm test:boundaries`（`scripts/check-boundaries.mjs`），
  在 CI 的 `pack-smoke` 与 `publish` job 里跑；实时数字看脚本输出，不写死。

## 6. 约定速查

- TS 严格且挑剔：`noUncheckedIndexedAccess`（下标得 `T | undefined`）、
  `exactOptionalPropertyTypes`（不能给可选键赋 `undefined`）、`verbatimModuleSyntax`
  （纯类型 import **必须**写 `import type`）。
- 语言：标识符/注释/commit 一律英文；`docs/ARCHITECTURE.md` 与 `TODOS.md` 中文；
  用户文档成对（`.md` / `.zh-CN.md`）。
- Commit：`type(scope): subject`（`feat(viewer): …`、`fix(bim): …`）。
- 单测：vitest、`test/**/*.test.ts`、node 环境、无 DOM，断言公开契约不断言私有 `#方法`。
- E2E：Playwright，用 `127.0.0.1`。视觉基线仅 canvas、SwiftShader、1% 容差，
  刷新用 `--update-snapshots` 并提交 PNG。
- `@scenio` 是已在用的 scope（`latest` 以 `npm view @scenio/scene-editor dist-tags` 为准）。
  发版靠推 tag 触发 `publish.yml`，认证是 npm 信任发布（OIDC），
  无 token / 无人工 OTP，provenance 自动生成；**推 tag 等同于发布，须用户明确要求**，
  agent 不得自行 `npm publish`。配置不匹配时 OIDC exchange 报 `404 package not found`
  （不是包不存在），逐字段清单见 TODOS.md §五。
