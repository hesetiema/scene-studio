# 设计契约红绿灯（公开面 · 单一事实源 · 文档忠实度）

改到以下任一情形前读本文件：新增/修改 `RuntimeContract` 成员、写插件（`plugins/`、`three/plugins/`）、
对外工具/JSON Schema、弃用或收敛加载器、写公开文档 recipe。交付前逐条过 §6 红灯清单。

> §5 的条目来自 2026-12-23 对一轮"三方向一起铺"的改动的审查，全部是真发生过、门禁全绿仍漏掉的类型。

## 1. runtime 能力只走契约；`as` 是红灯

插件拿到的只有 `PluginContext`：`runtime: RuntimeContract` + `editor: PluginEditorApi`，两者刻意不含
`THREE.Scene/Renderer`。

```ts
// 红灯：cast 到未声明的形状 —— 换 runtime 静默 no-op，duck-typed 测试永远测不出
const rt = context.runtime as { scene?: THREE.Scene; renderer?: { clippingPlanes?: THREE.Plane[] }; render?: () => void };
if (!rt.scene || !rt.renderer) return;

// 绿灯：能力上契约（可选成员），三处同步：契约 + FakeRuntime 兜底 + ThreeRuntime 实现
// runtime/runtime-contract.ts —— 注释写明适用后端（WebGL / WebGPU）与降级行为
readonly scene?: THREE.Scene;
```

- 禁止 `context.runtime as X`、`runtime as unknown as X` 摸未声明成员。只服务 `ThreeRuntime` 的能力
  必须走**可选契约成员**（或可辨识守卫 `'scene' in runtime`），并说明自定义 runtime 的 no-op 语义。
- 新能力四件套缺一不合并：契约可选成员、`FakeRuntime` 可观测兜底、`ThreeRuntime` 实现、经公开缝
  （`el.use` → `plugin-host`，或 `createSceneEditor` facade）的集成测试。
- 插件不写文档；要持久化走 `custom` 节点（v6 已有），不升 v7。瞬态覆盖层自己 `addDisposer` 释放
  几何/材质并归零；改画面的操作必须请求一帧（不变式 10）。
- 测试用 `{ scene, renderer, render }` 这种 duck-type 只证明算法分支，**不能**证明插件在真实宿主生效；
  不得用它替代集成测试。clipping helper 是否被自己的全局平面裁、WebGPU 后端是否认该字段，都属未验证。

## 2. 一份 schema，所有消费者

Zod 是唯一事实源；给 LLM / MCP / 表单 / 文档的 JSON Schema 与字段清单必须派生，或附一份对齐测试。

- 反例（已发生）：`set_material.inputSchema.material = { type: ["object","null"] }`、`set_view.view =
  { type: "object" }` —— 模型看不到 `color/roughness/metalness/map…` 与 `ViewState` 字段，只能猜；
  校验侧却是 `MaterialSchema`（`strictObject`）与整份 `ViewStateSchema`。手写 schema 与 Zod 两套必漂移。
- 对外入参出现 `z.record(z.string(), z.unknown())` = 红灯。要么具体 `z.object`，要么 `parse` 后**对
  目标结构整份再 parse**（如 `ViewStateSchema.parse(applyViewPatch(base, patch))`），非法值必须在落盘前拒。
- `parse` 通过 ≠ 可撤销。对外写「每次调用都校验/可原子撤销」前逐工具核对：`view`/selection 是展示态、
  不是命令；`executeBatch` 逐条执行 = 半应用，不叫原子。缺 `transaction`/`validate`/分页/幂等/allowlist
  时在文档里明说。
- 新增工具的最小验收：每个定义有 ①最小合法入参执行成功 ②明显非法入参返回 `ok:false`
  ③对应 Zod 校验规则（refine/strict）在 schema 或对齐测试里可见。

## 3. `@deprecated` 不是收敛

- 收敛三步缺一不可：①生产调用方清零（`rg createOldThing`）；②旧实现委托新实现或共享 helper；
  ③行为差异进 CHANGELOG `Migration / Breaking`。
- 行为变更不得写成 "strict superset"：先列旧/新默认值、阈值、语义差。已发生：旧加载器默认
  `normalize=true` 且无条件 `scale = targetSize / maxDim`；新加载器默认 `false` 且仅 `maxDim > 10 || < 0.2`
  才缩放 —— 默认行为与迁移结果都不同。
- 依赖方向：新模块不得 import 旧模块取 helper（抽到中立文件）；否则弃用路只是换了皮。
- 包装根节点、少/多一层 group、重命名都属公开语义变更：写进说明并检查下游（如 `createSrcDocument` 的
  节点粒度、outliner 深度）。

## 4. 文档算代码

- 文档里的 TS 片段必须可编译：放 `examples/` 或加了扫描的 doc-test；否则片段旁标注「未编译示例」。
- 写 recipe 前默念「另一个模型只抄它能不能跑通」：签名是否现版（MCP `registerTool` 现为对象配置）、
  JSX 要给 `IntrinsicElements` 声明或改纯 HTML、TS 断言是否要 `unknown` 中转（`as ThreeRuntime` 可能不重叠）。
- 绝对句逐条可证：「每次」「永远」「严格超集」必须有测试或逐项枚举支撑。宣称与代码不一致 = 缺陷，不是措辞。
- 往 `API.md` 插章节先看上下文是否是表格/列表中间 —— 不要把既有行切到新标题下。

## 5. 公开面预算（1.0 前尤其）

- 新 export 先问「能不能留在宿主 / `examples/`」；能被 ≥2 个真实宿主复用的才进 SDK 入口。
- 一次改动加几十个符号 = 一次性背上长期 semver 债。拆两步：先 `examples/` 或 recipe 验证 → 再升契约。
- 导出清单：`git diff -- packages/scene-editor/src/index.ts packages/scene-editor/src/*-entry.ts | grep '^+'`。

## 6. 提交前红灯清单（逐条过，未过不得写「已完成」）

| # | 检查 | 证据 / 命令 |
|---|---|---|
| 1 | 插件、适配层、element 无未声明的 runtime 访问 | `rg "runtime as \|as unknown as" packages/scene-editor/src` |
| 2 | 对外入参无裸 `z.record(z.string(), z.unknown())` | `rg "z\\.record\\(z\\.string\\(\\), z\\.unknown\\(\\)\\)" packages/scene-editor/src` |
| 3 | 每个工具定义：合法入参 + 非法入参各一例 | 读 `test/**/*tool*.test.ts` 与定义并排 |
| 4 | 新 runtime 能力 = 可选契约 + Fake 兜底 + Three 实现 + 经公开缝集成测试 | `git diff packages/scene-editor/src/runtime/runtime-contract.ts` |
| 5 | `@deprecated` 附带：调用方清零 / 委托或共享 helper / Migration 条目 | `rg "@deprecated" -A4 packages/scene-editor/src` |
| 6 | 文档宣称与代码一致：默认值、阈值、校验范围、撤销范围 | 对照 diff 与实际行为逐句核 |
| 7 | 文档代码片段过 `tsc`，或明确标注未编译 | `pnpm typecheck`；`examples/` 在 tsconfig 内 |
| 8 | `API.md` 表格/章节结构未被截断，TOC 对得上 | 看 diff 上下文，不只看新增行 |
| 9 | 新 export 已列清单，且每个有一句「为何不进宿主」 | 入口文件 diff |
| 10 | 测试至少一条走真实 seam；新绿用例做过一次变异检查（改坏判据恰好那例变红） | 改一处判据 → 跑单测 → 还原 |
| 11 | 按需渲染未被绕过：自定义绘制在 `FrameLoop`/`RenderDirty` 内，没有第二条渲染路径 | `pnpm test:perf` 或结构化计数（draw calls / batches） |
| 12 | 公共文档改动成对（`README.md` / `README.zh-CN.md`、`AGENTS.md` / `AGENTS.zh-CN.md`） | `git status` |

> 第 10 条是仓库既有惯例：测试绿不代表有效。改掉被测行为的一个判据，确认**恰好**那一例红。
