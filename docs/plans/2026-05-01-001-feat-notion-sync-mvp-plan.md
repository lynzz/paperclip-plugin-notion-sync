---
title: "feat: Notion Sync MVP — Notion Database → Paperclip issues"
type: feat
status: completed
date: 2026-05-01
origin: docs/brainstorms/2026-05-01-notion-sync-mvp-requirements.md
---

# feat: Notion Sync MVP — Notion Database → Paperclip issues

## Overview

实现 `@spx/paperclip-plugin-notion-sync` 的 MVP：在 Paperclip project 详情页注册一个
`toolbarButton`，点击后由插件 worker 调 Notion API（按 settings 中的
`statusPropertyName + readyValue` 过滤 Database），把每个匹配的 Page 创建为该 project
下的 issue。幂等键为 `originKind=plugin:spx.paperclip-plugin-notion-sync` +
`originId=<notion-page-uuid>`，重复点击不会重建。

## Problem Frame

PM 在 Notion 维护需求、工程师在 Paperclip 用 issue 驱动 agent 抢占；当前只能手动复制粘贴，
导致重复劳动、丢失 Notion ↔ Paperclip 关联、且 agent 拿不到 PM 持续维护的上下文。
（详见 origin §Problem Frame。）

## Requirements Trace

直接来自 origin requirements doc，每条至少由一个 Implementation Unit 覆盖：

- R1. Notion Database + filter 列出候选 Page（U2 worker 同步流程）
- R2. 仅 toolbarButton + project 范围（U1 manifest + U6 UI）
- R3. 每 Page 创建一条 issue 落到当前 project（U2、U5）
- R4. 字段映射 title / description / originKind / originId（U2、U4）
- R5/R5a/R5b. 幂等通过 `originKind+originId` 检索；删后再同步会重建；单条失败不阻断（U2、U5）
- R6/R7/R8/R9. 拆解模式：MVP 仅实现 `none`，settings 字段保留 `checklist`/`llm`，按钮选中其他模式时按 `none` 处理并在摘要里加一行提示「mode <x> 未实现，已按 none 同步」（U1 settings schema、U2 主流程）
- R10/R10a/R10b. 同步态 UI：阻塞、按钮 Syncing+disable、完成弹摘要（U6）
- R11/R12/R12a. settings + secret 引用 + instance-level（U1）
- R13/R14. 必填 status filter；缺失则按钮 disable（U1、U6）
- R15. Notion API 串行 + 静态 350ms sleep（U3）
- R16/R17. block→Markdown 仅文本类 + 末尾追加原页链接（U4）

S1–S4 验收场景在每个相关单元的 Test scenarios + 顶层集成测试 (U7) 中覆盖。

## Scope Boundaries

非目标（保留 origin §Scope Boundaries 不变）：反向同步、增量更新、cron/webhook、多 Database、
多 company、深度字段映射、删后防重创、错误细节面板、retry、`ctx.streams`、完整 block 转换、
npm 发布。

## Context & Research

### Relevant Code and Patterns

- `src/manifest.ts` — 现有脚手架 manifest（仅 dashboardWidget），需要替换为 `toolbarButton`
  + `instanceConfigSchema`
- `src/worker.ts` — 现有脚手架 worker；`ctx.events`/`ctx.data`/`ctx.actions` 用法可参考
- `src/ui/index.tsx` — 现有 React 组件；`usePluginAction` 调用模式可直接复用
- `tests/plugin.spec.ts` — 用 `createTestHarness` 的模式；testing harness 已内置
  `issues.list/create` 模拟（见 `paperclipai-plugin-sdk/src/testing.ts:672-737`），
  对 originKind/originId 检索逻辑天然支持
- SDK 关键 API（来自 `/Users/lzz/superset/paperclip/feat-plugin-notion-sync/packages/plugins/sdk/`）：
  - `ctx.http.fetch(url, init)` — 需 `http.outbound`
  - `ctx.secrets.resolve(ref)` — 需 `secrets.read-ref`
  - `ctx.issues.list({ companyId, projectId, originKind, originId })` — 需 `issues.read`
  - `ctx.issues.create({ companyId, projectId, title, status, originKind, originId, ... })` — 需 `issues.create`
  - `ctx.actions.register(key, handler)` — 由 UI 通过 `usePluginAction` 调用
  - `manifest.instanceConfigSchema: JsonSchema` — instance-level settings；host 渲染默认表单
  - `ui.slots[].type = "toolbarButton"` + `entityTypes: ["project"]` + `exportName`
  - 工具函数：`createTestHarness({ manifest, capabilities })` 用于单元/集成测试

### Institutional Learnings

无 `docs/solutions/` 历史可参考（新仓库）。

### External References

- Notion API `databases/query`：filter payload 对 `status` property 类型为
  `{ property, status: { equals: "Ready" } }`；对 `select` 类型为
  `{ property, select: { equals: "Ready" } }`。MVP 决策：**只支持 `status` property 类型**
  （origin R13 措辞已是 status property），如果用户的 Database 用的是 `select`，可在 v2 扩展。
  按钮可在 settings 校验阶段调一次轻量 query 自检（留 deferred）。
- Notion API `blocks/{id}/children`：分页（`has_more` + `next_cursor`），需循环拉完一页所有 block。
- Notion 默认速率：3 req/s；350ms 静态 sleep 安全。
- Block→Markdown：MVP 不引入 `notion-to-md`（活跃但带 dependencies + bundle size），手写
  ~100 行覆盖 7 种 block 类型即可；后续若复杂度上来再切。

## Key Technical Decisions

- **不引入 `notion-to-md`，手写 minimal converter** — 仅 7 种 block 类型，手写代码量小
  且零依赖，避免插件 bundle 膨胀。Rationale：origin 已锁 R16 范围，社区库的扩展能力 MVP 用不到。
- **Notion client 是一个独立模块（`src/notion/client.ts`）+ 静态 sleep 内置在
  `request()` 包装里**，调用方只写业务流程，不需要每次手动 sleep。Rationale：把 R15
  限速逻辑收敛在一处，避免业务流程里散落 `await sleep(350)`。
- **同步主流程在 worker 的 `actions.register("sync-project", handler)` 内**，UI
  只负责 disable+调用+渲染摘要。Rationale：业务逻辑在 worker 容易测（harness），UI 只剩交互。
- **幂等检索用 `ctx.issues.list({ companyId, projectId, originKind, originId })`**，
  每个 Page 一次（单 Page 检索精确命中，避免一次性 list 全 project 然后客户端过滤）。
  Rationale：SDK 已支持 originKind+originId 联合过滤（见 testing.ts:672-676 + 真实
  protocol.ts:729-735），数据量与正确性都更优。Trade-off：会多一次 RPC（host 内进程内，
  非 Notion API），但不计入 R15 的 350ms 限速预算。
- **字段映射 status 用 Paperclip 默认值**，不读 manifest 默认 → 直接不传 `status`
  让 host 走默认。Rationale：origin R4 显式说"其他字段使用 Paperclip 默认值"。
- **拆解模式 `checklist`/`llm` 在 MVP 不实现**，但 settings schema 字段保留 + 选中后
  worker 按 `none` 走 + 摘要里加一条 warning 行。Rationale：origin §Key Decisions 第 2 条
  允许"settings 字段保留住，后续 PR 增量补"，避免 settings 改 schema 二次迁移。
- **同步阻塞 + 不接 `ctx.streams`** — UI 调 action 后 await，结果在同一个 promise 返回。
  Rationale：origin R10b 锁定。

## Open Questions

### Resolved During Planning

- **如何检索 originKind+originId 已存在的 issue** → 用 `ctx.issues.list({ companyId,
  projectId, originKind, originId })`；SDK protocol 与 testing harness 都直接支持。
- **block→md 用社区库还是手写** → 手写（见 Key Technical Decisions）。
- **toolbarButton 摘要展示在哪** → 在按钮组件内部 `useState` 维护一个本地结果区域，
  按钮旁/下方渲染最近一次摘要文本（首版不开 modal，保持极简；origin §R10 措辞是
  "modal/drawer 展示一条简短摘要"——为简化 MVP，用 button 旁边的小 status text，
  origin 在 §Key Decisions "UI 简化到极致" 已为此留口）。
- **拆解模式 checklist 子 issue 的 originId 设计** → 推迟到 R7 实际实现的 PR；MVP
  不写代码就不存在该问题。

### Deferred to Implementation

- Notion API 错误响应的具体形状（401 vs 429 vs 5xx 文案）：在 U3 实现 `request()`
  时观察实际响应字段决定如何 surface 到摘要里的 `Failed K`。
- `ctx.issues.create` 在 host 端对 status 缺省的真实默认值：观察创建出的 issue 状态
  是不是 agent 可立即抢占（S2）。如果默认是 `done` 之类则 U2 需显式传 `status: "todo"`。
- `instanceConfigSchema` 的 `secret` 字段在 host 默认表单的 UX：是否原生支持「secret
  ref 选择器」，还是需要用 `format: "uri"` 之类规约。U1 实现时实际尝试。
- Notion `databases/query` 对 `status` property 的 filter payload 在不同 workspace
  类型（personal vs team）的边角差异（origin §Outstanding §R13 deferred）：U3 联调
  时实测一次再加注释，不预先抽象。

## High-Level Technical Design

> *This illustrates the intended approach and is directional guidance for review, not
> implementation specification. The implementing agent should treat it as context, not
> code to reproduce.*

```text
┌─────────────────────────────────────────────────────────────────────┐
│ Paperclip project 详情页                                             │
│  ┌────────────────────┐                                             │
│  │ SyncToolbarButton  │ ── click ──▶ usePluginAction("sync-project") │
│  │  (src/ui/index.tsx)│              │                              │
│  │  status: idle/run/ │              │ {projectId, companyId}        │
│  │          summary   │◀── result ───┘                              │
│  └────────────────────┘                                             │
└─────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼  (worker RPC)
┌─────────────────────────────────────────────────────────────────────┐
│ worker.ts  actions.register("sync-project", handler)                 │
│                                                                      │
│  1. read settings (ctx.config) → validate filter present             │
│  2. resolve token  (ctx.secrets.resolve)                             │
│  3. NotionClient.queryDatabase(filter)  ← 350ms gate                 │
│  4. for each page:                                                   │
│       a. ctx.issues.list({originKind, originId})  → skip if exists   │
│       b. NotionClient.fetchBlocks(pageId)         ← 350ms gate       │
│       c. blocks → markdown   (src/notion/markdown.ts)                │
│       d. ctx.issues.create({title, description, originKind, ...})    │
│       e. tally Created/Skipped/Failed                                │
│  5. return summary                                                   │
└─────────────────────────────────────────────────────────────────────┘
```

模块划分（约 5 个文件，全部新建在 `src/` 下）：
- `src/notion/client.ts` — `queryDatabase` / `fetchAllBlocks` + 内置 350ms sleep + 错误归一
- `src/notion/markdown.ts` — `blocksToMarkdown(blocks): string`
- `src/notion/types.ts` — Notion API 响应的最小 type 子集
- `src/worker.ts` — 改写，注册 `sync-project` action
- `src/ui/index.tsx` — 改写为 `SyncToolbarButton`

## Implementation Units

- [x] **Unit 1: 重写 manifest 与 settings schema**

**Goal:** 把脚手架的 dashboardWidget 替换成 toolbarButton，声明完整 capabilities
和 `instanceConfigSchema`。

**Requirements:** R2, R11, R12, R12a, R13, R14

**Dependencies:** None

**Files:**
- Modify: `src/manifest.ts`
- Test: `tests/manifest.spec.ts` (new)

**Approach:**
- `id` 保持 `spx.paperclip-plugin-notion-sync`
- `capabilities` 设为 origin CLAUDE.md 列出的 8 项（去掉脚手架默认的 `events.subscribe`
  如果 worker 不再监听事件；保留 `plugin.state.read/write` 留给后续）
- `ui.slots`: 单条 `toolbarButton`，`id: "sync-project"`，`exportName: "SyncToolbarButton"`，
  `entityTypes: ["project"]`，`displayName: "Sync from Notion"`
- `instanceConfigSchema` 用 JSON Schema（不引入 zod，保持脚手架风格）：
  - `notionTokenRef: string` (description 标注是 secret ref)
  - `databaseId: string`
  - `statusPropertyName: string` (default 留空)
  - `readyValue: string` (default 留空)
  - `breakdownMode: enum["none","checklist","llm"]` default `"none"`
  - `breakdownAgentId?: string`
- 移除现有 `dashboardWidget` 槽

**Patterns to follow:**
- `PaperclipPluginManifestV1` interface (shared/src/types/plugin.ts:277)
- 现有 `src/manifest.ts` 的格式

**Test scenarios:**
- Happy path: manifest export 通过 `PaperclipPluginManifestV1` 类型检查（tsc 即覆盖；
  spec 用 `expect(manifest.id).toBe(...)` + `expect(manifest.ui.slots[0].type).toBe("toolbarButton")`）
- Happy path: `instanceConfigSchema` 含必填字段 `databaseId`/`statusPropertyName`/`readyValue`
- Edge case: `capabilities` 包含 `issues.read`/`issues.create`/`ui.action.register`
  /`http.outbound`/`secrets.read-ref`/`instance.settings.register`

**Verification:**
- `pnpm typecheck` 通过
- `pnpm build` 产出 `dist/manifest.js`
- 测试断言上述字段存在

---

- [x] **Unit 2: Notion API client（含限速与错误归一）**

**Goal:** 提供 `NotionClient` 封装 `queryDatabase` 与 `fetchAllBlocks`，把 R15 的
350ms sleep 收敛在 client 内部，调用方无需关心。

**Requirements:** R1, R15

**Dependencies:** Unit 1（消费 settings 字段类型）

**Files:**
- Create: `src/notion/client.ts`
- Create: `src/notion/types.ts`
- Test: `src/notion/client.test.ts`

**Approach:**
- `class NotionClient { constructor(opts: { token: string; fetch: (url, init) => Promise<HttpResponse> }) }`
  接受 `ctx.http.fetch` 注入，便于测试。
- 内部维护 `lastCallAt: number`；每次 request 前 `await waitFor(350 - (now - lastCallAt))`，
  保证两次调用间隔 ≥350ms。
- `queryDatabase(databaseId, filter): Promise<NotionPage[]>` —
  POST `https://api.notion.com/v1/databases/{id}/query`，header `Notion-Version: 2022-06-28`，
  body `{ filter }`。仅返回 `results: NotionPage[]`（MVP 不分页处理 — Database 拉
  数十页 Ready 已超过用户耐心，超过 100 条 Page 由后续 PR 处理；如果触发分页用 `console.warn`
  记一行）。
- `fetchAllBlocks(pageId): Promise<NotionBlock[]>` — GET `/v1/blocks/{id}/children`，
  循环 `next_cursor` 直到 `has_more: false`，把所有 block 平铺返回（不做嵌套；嵌套
  block 出现频率低，origin §R16 也只列顶层文本类）。
- 错误归一：HTTP 非 2xx 抛 `NotionApiError(status, code, message, pageId?)`，主流程捕获后计入
  `Failed K`。
- `buildStatusFilter(propertyName, value)` 辅助函数：返回
  `{ property: propertyName, status: { equals: value } }`。

**Patterns to follow:**
- 用普通 `class` + 注入 `fetch`；vitest 测试时构造 fake fetch 即可
- 错误类用普通 `Error` 子类，不引入第三方

**Test scenarios:**
- Happy path: `queryDatabase` 用 fake fetch 返回 5 条 page → 收到 5 条 `NotionPage`
- Happy path: `fetchAllBlocks` 第一页 `has_more: true` + 第二页 `has_more: false`
  → 合并返回所有 block，且 fetch 被调用 2 次
- Edge case: 两次连续调用之间真实间隔 ≥ 350ms（用 fake timer 或真实 timestamp 断言）
- Error path: fake fetch 返回 401 → 抛 `NotionApiError(status=401, code="unauthorized")`
- Error path: fake fetch 返回 429 → 同样抛 `NotionApiError(429)`，主流程会兜底（不在 client 重试）
- Edge case: `buildStatusFilter("Status", "Ready")` 返回正确 payload 形状

**Verification:**
- 单元测试全绿
- 真实集成在 U7

---

- [x] **Unit 3: Notion block → Markdown 转换**

**Goal:** 把 `NotionBlock[]` 渲染成 Markdown 字符串，覆盖 R16 的 7 种类型，其他类型走占位。

**Requirements:** R16, R17

**Dependencies:** Unit 2（消费 `NotionBlock` 类型）

**Files:**
- Create: `src/notion/markdown.ts`
- Test: `src/notion/markdown.test.ts`

**Approach:**
- 单函数 `blocksToMarkdown(blocks: NotionBlock[]): string`
- 按 block.type 分支：
  - `paragraph`: rich_text → plain text（保留 bold/italic/code 标记）
  - `heading_1/2/3`: `# ` / `## ` / `### `
  - `bulleted_list_item`: `- `
  - `numbered_list_item`: `1. `（不维护连续编号，Markdown 渲染器会自动连续；MVP 接受）
  - `to_do`: `- [ ]` / `- [x]` 取决于 `checked`
  - `quote`: `> `
  - `code`: ``` ``` ```
  - 其他：`> _[unsupported block: <type>]_`
- rich_text 内嵌 helper：`renderRichText(rt[]): string`，处理 `annotations.bold`
  → `**...**`、`code` → `` `...` ``、`italic` → `*...*`，其他 annotation 忽略。
- `appendSourceLink(md: string, pageUrl: string): string` 追加 `\n\n---\n[Source on Notion](url)`。

**Patterns to follow:**
- 纯函数，无副作用，便于测试

**Test scenarios:**
- Happy path: 单段落 → `"plain text"`
- Happy path: `heading_2` + `bulleted_list_item` × 2 → `"## H\n\n- a\n- b"`
- Happy path: `to_do` checked + unchecked → `"- [x] done\n- [ ] todo"`
- Happy path: code block 渲染含 language fence
- Happy path: rich_text bold + italic 嵌套渲染正确
- Edge case: `table` 类型 → `> _[unsupported block: table]_`
- Edge case: 空 blocks 数组 → `""`
- Happy path: `appendSourceLink("body", "https://notion.so/x")` → 末尾追加固定行

**Verification:**
- 测试全绿

---

- [x] **Unit 4: worker 同步主流程（sync-project action）**

**Goal:** 注册 `sync-project` action，执行端到端：读 settings → 调 Notion → 幂等 → 创建
issue → 返回摘要。

**Requirements:** R1, R3, R4, R5, R5a, R5b, R6, R9, R13, R14, R17

**Dependencies:** Unit 1, 2, 3

**Files:**
- Modify: `src/worker.ts`
- Test: `tests/worker.sync.spec.ts` (new)

**Approach:**
- `definePlugin({ async setup(ctx) { ... } })` 内：
  - 移除脚手架的 `events.on("issue.created")` / `data.register("health")` / `actions.register("ping")`，
    保留 `onHealth`
  - `actions.register("sync-project", async (params) => syncProject(ctx, params))`
- `syncProject(ctx, { projectId, companyId })`:
  1. 读 `ctx.config` 拿 `notionTokenRef / databaseId / statusPropertyName / readyValue
     / breakdownMode`。如果 `statusPropertyName` 或 `readyValue` 为空 → 抛
     `ConfigError("filter not configured")`（按钮 UI 已 disable，这里是兜底）。
  2. `token = await ctx.secrets.resolve(notionTokenRef)`
  3. `client = new NotionClient({ token, fetch: ctx.http.fetch })`
  4. `pages = await client.queryDatabase(databaseId, buildStatusFilter(statusPropertyName, readyValue))`
  5. `let created=0, skipped=0, failed: { pageId, message }[] = []`
  6. for `page` of `pages`：try {
       a. `existing = await ctx.issues.list({ companyId, projectId,
          originKind: "plugin:spx.paperclip-plugin-notion-sync", originId: page.id })`
       b. 如果 `existing.length > 0` → `skipped++`，continue
       c. `blocks = await client.fetchAllBlocks(page.id)`
       d. `body = appendSourceLink(blocksToMarkdown(blocks), page.url)`
       e. `title = extractTitle(page)`（helper：从 `page.properties` 中找 type=title 的 property）
       f. `await ctx.issues.create({ companyId, projectId, title, description: body,
          originKind: "plugin:spx.paperclip-plugin-notion-sync", originId: page.id })`
       g. `created++`
     } catch (err) { `failed.push({ pageId: page.id, message: errMessage(err) })` }
  7. 如果 `breakdownMode !== "none"`：在返回里加 `warning: "mode <x> 未实现，按 none 同步"`
  8. return `{ created, skipped, failed, warning? }`

**Patterns to follow:**
- worker 主流程纯函数化（便于 harness 注入 fake fetch）
- 错误用 try/catch 包到 per-page 粒度，不让单条失败炸掉整批（R5b）

**Test scenarios:**
- Happy path: settings 完整，5 个 Ready page，全新 → `{created:5, skipped:0, failed:[]}`，
  `ctx.issues.create` 被调用 5 次，每次 originKind/originId 正确（覆盖 S1）
- Happy path: 重复同步同一批，第二次 → `{created:0, skipped:5, failed:[]}`（覆盖 S3）
- Edge case: settings 缺 `readyValue` → 抛 `ConfigError`，UI 由 U6 在调用前已 disable
  按钮，但 worker 仍兜底
- Error path: 第 3 个 page 的 `fetchAllBlocks` 抛错 → `{created:4, skipped:0,
  failed:[{pageId:p3, message}]}`，其他 4 条仍创建成功（覆盖 S4、R5b）
- Error path: `ctx.secrets.resolve` 失败 → action 整体失败（pages 都没开始处理），
  错误向 UI 透传
- Edge case: `breakdownMode: "checklist"` → 行为同 `none`，返回值多一条 `warning`
- Integration: 创建后用 harness 重新 `ctx.issues.list` 查到对应 originId，验证
  幂等键真的写进了 issue（覆盖 R5）
- Edge case: page 标题 property 缺失 → fallback 到 `"(untitled)"` 而不是抛错
  （维护 R5b 的容错精神）

**Verification:**
- harness 测试全绿
- S1/S3/S4 在 U7 集成测试再次验证

---

- [x] **Unit 5: SyncToolbarButton UI**

**Goal:** project toolbarButton 组件：判断 settings 是否就绪 → disable / 调用 action /
显示 Syncing / 渲染摘要。

**Requirements:** R2, R10, R10a, R10b, R14

**Dependencies:** Unit 1（slot 声明）, Unit 4（action 名）

**Files:**
- Modify: `src/ui/index.tsx`
- Test: `tests/ui.button.spec.tsx` (new — 用 `@testing-library/react`，需新加 devDep
  `@testing-library/react` + `jsdom`；如果团队不希望加 devDep，则用纯函数化 hook
  逻辑测试代替，UI 渲染靠 dev:ui 手测；MVP 我们选后者以避免新依赖)
- 实测路径：`pnpm dev:ui` + 在 paperclip 实例 file:install 后人工跑 S1。

**Approach:**
- 导出 `SyncToolbarButton(props: PluginToolbarButtonProps)` 作为 manifest 声明的 `exportName`
- 用 `useHostContext()` 拿 `companyId / entityId(projectId)`
- 用 `usePluginData("settings-readiness")` 简化判断 — 但 SDK 没有内置「读 config」
  的 UI hook。决定走另一条路：
  - 在 worker 注册 `data.register("settings-readiness", () => ({ ready: bool, missing: [...] }))`
    返回 settings 是否完整
  - UI 用 `usePluginData` 拉，按 `ready` disable 按钮 + tooltip 提示去 settings 页
- `usePluginAction("sync-project")` + 本地 `useState<{phase: "idle"|"running"|"done", summary?, error?}>`
- 渲染：
  - `idle` 且 `ready=false`：button disabled, label `"Sync from Notion"`, title=`"Configure Notion settings first"`
  - `idle` 且 `ready=true`：button enabled, label `"Sync from Notion"`
  - `running`：button disabled, label `"Syncing..."`
  - `done`：button enabled + 旁边 status text `"Created N · Skipped M · Failed K"`
    （failed 列表 hover 展开 page id，但 MVP 只显示数字 + 第一条 page id 即可）

**Patterns to follow:**
- SDK README §Toolbar launcher with a local modal 示例（但 MVP 不开 modal，直接 inline status）
- 现有 `src/ui/index.tsx` 的 import 风格

**Test scenarios:**
- 见 Files 段说明：UI 单测放弃（避免新 devDep），改为：
  - 把 `computeButtonState({ready, phase, summary})` 抽成纯函数放在 `src/ui/state.ts`
  - 对 `state.ts` 写 vitest（无 React 渲染依赖）：
    - Happy path: `phase=idle, ready=true` → `{disabled:false, label:"Sync from Notion"}`
    - Happy path: `phase=running` → `{disabled:true, label:"Syncing..."}`
    - Happy path: `phase=done, summary={created:5, skipped:0, failed:[]}` →
      `{label:"Sync from Notion", statusText:"Created 5 · Skipped 0 · Failed 0"}`
    - Edge case: `ready=false` → `{disabled:true, tooltip:"..."}`
    - Edge case: `summary.failed.length > 0` → status text 含 `Failed: N`，
      第一条 pageId 在 status text 第二行
- 真实交互在 S1/S2 人工演示验收

**Verification:**
- `pnpm typecheck` 通过
- `pnpm build` 产出 `dist/ui/index.js`
- 人工 file:install 进 paperclip 实例，按钮出现在 project toolbar，settings 缺失时 disable，
  填好后点击触发同步并展示摘要

---

- [x] **Unit 6: 集成测试 + 验收脚本**

**Goal:** 用 `createTestHarness` 跑端到端测试覆盖 S1–S4。

**Requirements:** S1, S2, S3, S4

**Dependencies:** Unit 1–5

**Files:**
- Create: `tests/integration.spec.ts`
- Modify: `tests/plugin.spec.ts`（删掉脚手架的 ping 测试，改为只验 manifest 加载）

**Approach:**
- `createTestHarness({ manifest, capabilities: manifest.capabilities })`
- 注入 fake `ctx.http.fetch`：根据 URL 返回预置的 Notion fixtures
  （`tests/fixtures/notion-database.json` + `tests/fixtures/notion-page-blocks.json`）
- 注入 fake `ctx.secrets.resolve` → 返回固定 token
- 注入 fake `ctx.config` → `{ databaseId, statusPropertyName: "Status", readyValue: "Ready", ... }`
- harness 内置 `issues.list/create` 实现支持 originKind/originId（已确认见 testing.ts:672-737）
- 调用 `harness.performAction("sync-project", { projectId, companyId })` 直接复用 SDK 行为

**Patterns to follow:**
- 现有 `tests/plugin.spec.ts` 风格

**Test scenarios:**
- **S1 验收**：fixtures 含 5 条 Ready + 3 条非 Ready；query 时 fake fetch 校验 filter
  payload 后只返回 5 条 Ready；同步后 harness 状态：5 个 issue 落到 projectId 下，
  非 Ready 的 page 一条都没建
- **S2 验收**：检查创建出的 issue `description` 非空且包含 `[Source on Notion]` 链接
  （字段完整度兜底）
- **S3 验收**：连续调 `performAction` 3 次，最终 issue 总数仍为 5
- **S4 验收**：fixture 中第 2 个 page 的 blocks fetch 强制返回 500，断言摘要
  `failed.length === 1` 且其余 4 条仍创建成功

**Verification:**
- `pnpm test` 全绿
- `pnpm typecheck` 通过

---

- [x] **Unit 7: 项目本地集成与文档**

**Goal:** 让插件能 `file:` 安装到本地 paperclip 实例并真实跑通 S1。

**Requirements:** Dependencies §"file: 本地安装"

**Dependencies:** Unit 1–6

**Files:**
- Modify: `README.md` — 用法、settings 字段、本地安装步骤
- Create: `docs/manual-test-checklist.md` — S1–S4 的人工验收脚本

**Approach:**
- README 新增段落：
  - "Settings 字段表"（每字段含义 + 是否必填）
  - "Notion 集成准备"（在 Notion 创建 internal integration、把 Database share 给它、
    拷 token）
  - "本地装入 Paperclip"（编辑 paperclip 实例的 `~/.paperclip/adapter-plugins.json`
    指向本仓库 `file:` 路径，重启实例）
  - "已知限制"（与 origin §Scope Boundaries 一致的 1-2 句摘要）
- 人工 checklist：步骤化复刻 S1（5 Ready + 3 干扰）、S3（重复同步）、S4（破坏一个 page）

**Patterns to follow:**
- 现有 README.md 结构（如有）

**Test scenarios:**
- Test expectation: none — 文档单元，不引入行为变更

**Verification:**
- 按 checklist 跑通 S1，issue 出现在 paperclip project，agent 能 checkout（S2）

## System-Wide Impact

- **Interaction graph:** UI button → `actions.sync-project` → `ctx.http.fetch` (Notion API) →
  `ctx.issues.list` + `ctx.issues.create` (host)。无 event 订阅、无 job、无 webhook。
- **Error propagation:** Notion API 错误归一为 `NotionApiError` → per-page 捕获计入 failed；
  config 错误抛到 action 顶层让 UI 渲染错误态；secret resolve 错误同样到 UI 顶层。
- **State lifecycle risks:** 不写 `ctx.state`（origin §R5a 明确"不维护曾同步过的额外状态"）。
  幂等只靠 `originKind+originId` 在 issue 表上。即使 host 重启，状态正确性不受影响。
- **API surface parity:** 单一入口（toolbarButton），无需考虑跨 surface 一致性。
- **Integration coverage:** U7 用 harness 同时模拟 Notion fetch 与 host issues 表，
  覆盖 5 个跨层场景（settings 读 → secret 解析 → http → issues.list → issues.create）。
- **Unchanged invariants:** 不写回 Notion；不修改已存在的 Paperclip issue（即使 Notion
  侧改了 title/body，Paperclip 侧不动）；不改 `originKind` 命名空间约定（与 host 默认
  `plugin:<pluginKey>` 一致）。

## Risks & Dependencies

| Risk | Mitigation |
|------|------------|
| Notion API filter payload 对 status property 实际形状与 doc 不符 | U2 测试用真实 Notion playground 验一次，把响应保存为 fixture |
| `ctx.issues.create` host 端 status 默认值不是 agent 可抢占的状态 | U4 deferred 在实测中显式 `status: "todo"` 兜底 |
| settings 中 secret ref 在 host 默认表单上的 UX 不可用（用户不知道怎么填） | U7 README 写明 secret ref 格式 + 截图；如阻塞，加 `settingsPage` slot 自定义表单（v2） |
| Database 超过 100 条 Ready page 触发分页未处理 | U2 在分页时 `console.warn` + 摘要里加 warning，正式分页支持留 v2 |
| Notion API token 泄露 | 仅通过 `ctx.secrets.resolve` 拉取，永不进 plugin state；manifest 只存 ref；token 不写日志（U2 logger 显式不打 token） |
| `.paperclip-sdk/*.tgz` 在新机器上缺失 → `pnpm install` 失败 | README 写明刷新 SDK 快照流程；CLAUDE.md 已有此 gotcha |

## Documentation / Operational Notes

- README 新增 settings 表格 + 安装步骤 + 已知限制（Unit 7）
- 不需要 migration、监控接入；MVP 不发 npm

## Sources & References

- **Origin document:** [`docs/brainstorms/2026-05-01-notion-sync-mvp-requirements.md`](../brainstorms/2026-05-01-notion-sync-mvp-requirements.md)
- SDK reference: `/Users/lzz/superset/paperclip/feat-plugin-notion-sync/packages/plugins/sdk/README.md`
  （outside repo；CLAUDE.md 已记录路径）
- SDK protocol: `packages/plugins/sdk/src/protocol.ts:729-735`（`issues.list`
  支持 originKind+originId 过滤）
- SDK testing harness: `packages/plugins/sdk/src/testing.ts:672-737`（issues 内存实现）
- Manifest type: `packages/shared/src/types/plugin.ts:277-332`
- Notion API: `https://developers.notion.com/reference/post-database-query` /
  `https://developers.notion.com/reference/get-block-children`
