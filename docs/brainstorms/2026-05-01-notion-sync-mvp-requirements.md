---
date: 2026-05-01
topic: notion-sync-mvp
---

# Notion Sync MVP — Requirements

## Problem Frame

PM 在 Notion 中以 Database 形式维护产品需求；工程师在 Paperclip 中以 issue 形式被 agent 抢占执行。当前两侧手动复制粘贴，存在三个问题：

1. PM 写好需求后，需要工程师/PM 自己再到 Paperclip 录一遍，重复劳动且容易漏；
2. 复制过程中 Notion 页面 ID 与 Paperclip issue 的关联丢失，无法回查"这条 issue 来自 Notion 哪一页"；
3. 需求文本一旦从 Notion 复制到 Paperclip，agent 就拿不到 PM 在 Notion 持续维护的上下文（即便不回写状态，单向导入也比手抄强）。

本插件解决 **Notion → Paperclip 的单向"一键导入"**：让 PM 在 Notion 写需求，工程师/PM 在 Paperclip project 详情页点一下按钮，新需求即变成可被 agent 抢占的 issue。

## User Flow

```mermaid
flowchart TB
    A[PM 在 Notion Database 写/更新需求 Page] --> B[用户进 Paperclip project 详情页]
    B --> C[点击 toolbar 'Sync from Notion' 按钮]
    C --> D[插件调 Notion API 按 status filter 查询 Database]
    D --> E{遍历每个匹配 Page}
    E -->|originId 已存在 issue| F[跳过]
    E -->|不存在| G[按拆解模式创建 issue]
    G --> H{创建成功?}
    H -->|是| K[计入 Created]
    H -->|否| L[计入 Failed, 继续下一条]
    F --> M[计入 Skipped]
    K --> N[展示同步结果摘要 Created N · Skipped M · Failed K]
    L --> N
    M --> N
    N --> I[Agent 可抢占新创建的 issue]
```

## Requirements

**核心同步行为**

- R1. 插件读取一个由用户配置的 Notion Database，**按用户配置的 filter 过滤后**列出 Page 作为候选需求源。
- R2. 同步触发方式仅为：在 Paperclip **project 详情页 toolbarButton** 上点击 "Sync from Notion"。同步范围 = 该按钮所在 project。company 由 host context 提供。
- R3. 每条 Notion Page 创建为一条 Paperclip issue，issue 落到当前 project 下，company 取自 host context。
- R4. issue 字段映射（MVP 最小集）：
  - `title` ← Notion Page 的标题 property
  - `description` ← Notion Page 的正文（block 转 Markdown）
  - `originKind` ← `plugin:spx.paperclip-plugin-notion-sync`
  - `originId` ← Notion Page UUID
  - 其他 issue 字段（status、priority、assignee 等）使用 Paperclip 默认值，不从 Notion property 推导
- R5. 幂等：同步前用 `originKind + originId` 在当前 company 下检索**仍存在的** issue；存在则**跳过**，不更新、不重建。
- R5a. 若 Paperclip 侧已存在的 issue 被手工删除，再次同步**会重新创建** —— 不维护"曾经同步过" 的额外状态，删除即视为"未同步"。
- R5b. 同步过程**部分失败容忍**：每条 Page 独立处理，单条失败不阻塞其他 Page；最终摘要中失败条数计入 `Failed K`。

**范围过滤（必填）**

- R13. 插件 settings 必须配置 Notion filter，**不允许"全量拉取"**，避免历史/废弃 Page 被批量导入。MVP 最小化：以"status property name + ready value"两个字段表达（例如 status property = `Status`、ready value = `Ready`），插件内部组装为 Notion API 的 filter payload。
- R14. 若 ready value 为空字符串或 status property 名称缺失，按钮应禁用并提示去 settings 配置。

**拆解策略（默认 1:1，其他作为 opt-in）**

- R6. 默认模式：**1 条 Notion Page = 1 条 Paperclip issue**（不拆）。
- R7. opt-in 模式 A — **checklist 拆解**：当 Notion Page 含 `to_do` block 时，可选择把每个 to_do 变为子 issue（parent issue = 原需求 issue）。MVP 通过插件 settings 上的全局开关启用，不做按页粒度控制。
- R8. opt-in 模式 B — **LLM 拆解**：调用 `ctx.agents.invoke` 让 PM/admin 指定的"拆解 agent"读需求文本输出 N 个子任务，每个子任务变为子 issue。MVP 通过插件 settings 启用并指定 agentId。
- R9. 两个 opt-in 模式互斥（同一时刻最多一个生效）；都未启用即为默认 1:1 模式。

**同步结果反馈与同步态 UI**

- R10. 同步完成后，按钮所在 modal/drawer 展示一条简短摘要：`Created N · Skipped M · Failed K`，含失败项的 Notion page id（不展开错误细节，MVP 留作下一步）。
- R10a. 同步进行期间：toolbar 按钮 label 变为 `Syncing...` 且 `disabled`，防止重复提交；同步结束后恢复可点。**不**在 MVP 中接 `ctx.streams` 实时进度。
- R10b. 同步是同步阻塞调用：用户点击 → 等待 → 看到摘要。预期延迟数秒至十几秒（取决于 ready Page 数 × 串行延迟）。

**API 调用与限流（Notion 侧）**

- R15. Notion API 调用串行执行（query Database 1 次 + 每个 Page 拉 block 1 次）。两次调用间静态 sleep 350ms，作为客户端侧速率控制，避免触达 Notion 默认 3 req/s 上限。MVP 不读取 Notion 响应头里的限流字段、不做指数退避。

**正文转换（Notion block → Markdown）**

- R16. 仅支持以下文本类 block 转 Markdown：`paragraph`、`heading_1/2/3`、`bulleted_list_item`、`numbered_list_item`、`to_do`、`quote`、`code`。其他类型（`table`、`image`、`child_page`、`embed`、`callout` 等）转为占位文本 `> _[unsupported block: <type>]_`。
- R17. issue.description 末尾追加固定一行 `\n\n---\n[Source on Notion](<page_url>)`，让 agent 能跳回原页查看缺失内容。

**配置与凭证**

- R11. 插件 settings 至少包含：Notion API Token（secret 引用）、Database ID、status property name、ready value、拆解模式（`none` / `checklist` / `llm`）、LLM 拆解 agentId（仅模式为 `llm` 时必填）。
- R12. Notion API Token 必须通过 `ctx.secrets` 引用，不得明文存于 manifest 或 plugin state。
- R12a. 插件 settings 的作用域为 **instance-level**（单 company 部署假设）。若未来扩展到多 company，需把 settings 改为 company-scoped —— MVP 不做。

## Success Criteria

S1. **可演示场景**：PM 在 Notion Database 中预先准备 ≥5 条 status=Ready 的需求 Page（外加 ≥3 条非 Ready 状态作为干扰项）；工程师/PM 在 Paperclip 某 project 详情页点一次按钮，**仅** 5 条 Ready 需求 issue 出现在该 project 下，干扰项不被导入，标题正文正确，`originId` 与 Notion page 一一对应。
S2. 创建出的 issue 立即可被一个 Paperclip agent 抢占（checkout）并产出工作 —— 即字段完整度足以让 agent 跑起来，不会因 missing description / 异常字段卡住。
S3. 重复点击同步按钮 N 次（无任何 Notion 侧改动），issue 总数不增长（幂等通过）。
S4. 故意制造一条非法 Page（例如人为破坏其内容触发解析失败），同步后摘要应显示 `Failed: 1` 且其他 Ready Page 仍正常入库，整体同步不中断。

## Scope Boundaries

非目标（MVP **不做**）：

- 反向同步：Paperclip issue 状态 / 进度 / 评论不写回 Notion。
- 增量更新：Notion Page 修改后不会自动更新已存在的 Paperclip issue（已存在即跳过）。
- 触发方式扩展：不做 cron 定时同步、不做 Notion webhook。仅 toolbarButton 手动触发。
- 多 Database 支持：仅支持配置一个 Database ID。多 project 各自挑 Database 留给后续。
- 多 company 支持：settings 仅 instance-level，单 company 假设；多 company 留给后续。
- 字段深度映射：不把 Notion Database 的 status/priority/assignee property 映射到 Paperclip issue 的对应字段。MVP 只用 title + body。
- 已删除 issue 防重创：从 Paperclip 删除 issue 后，再次同步会重新创建。MVP 不维护"曾经同步过的 page id" 额外状态。
- 错误细节面板、retry、partial rollback：MVP 仅给出简短计数摘要 `Created N · Skipped M · Failed K`，不展开错误堆栈、不提供重试。
- 实时进度（streams / SSE）：MVP 仅按钮态 disable + 完成弹摘要，不接 `ctx.streams`。
- 完整 block 转换：表格、嵌套页面、图片、callout 等非文本 block 不转 Markdown，仅占位提示。
- npm 发布：MVP 不发版，仅本地 `file:` 安装。

## Key Decisions

- **单向、按按钮触发、project 范围、跳过已存在**：四个决策一致服务"最快可演示 + 最少边界情况"。任何一个改动（双向、cron、跨 project、update）都会显著放大工程量与失败模式空间。
- **拆解模式为可选三态而非默认**：默认 1:1 让 MVP 当天可用；checklist 与 LLM 作为 opt-in 给将来留扩展点，但不强制现在做。MVP 实现可以先只做 `none`，把 settings 字段保留住，后续 PR 增量补上 R7/R8 的实际逻辑。
- **`originKind` 用插件全限定名**：`plugin:spx.paperclip-plugin-notion-sync` —— 与 Paperclip host 的 `plugin:<pluginKey>` 命名约定一致，便于跨插件去重检索。
- **不映射 Notion Database properties 到 issue 字段**：避免 MVP 陷入字段语义对齐 / property 类型解析的兔子洞。
- **必须配置 status filter，不允许全量拉取**：避免首次同步把历史/废弃 Page 全部变成 issue。这条决策与"删除即重创"配合，让 PM 控制范围的方式是"在 Notion 里改 status"而非"在 Paperclip 里删 issue"。
- **部分失败容忍**：单条 Page 失败不影响其他，重复点同步可逐步把失败项追平 —— 与"R5 跳过已存在"形成自然的重试闭环，不需要单独的 retry 机制。
- **同步是阻塞同步、不接 streams**：UI 简化到极致，按钮变 Syncing→出摘要。MVP 同步规模数十页，体感数秒到十几秒可接受；接 streams 会让前后端协议、bridge、reconnect 三层复杂度涌入。
- **静态 350ms 客户端限速**：Notion API 默认 3 req/s 上限，350ms 间隔安全且无需读响应头。比"指数退避 + 并发"省一大块代码，对 MVP 体感差异可忽略。
- **block 只转文本类**：Markdown 转换覆盖的是 PM 写需求最常用的 block 类型；表格/图片/嵌套页等出现概率低且转换收益不抵代码代价，占位 + 原页链接是更便宜的兜底。

## Dependencies / Assumptions

- 假设 Paperclip host 提供的 `ctx.issues.create` 支持 `originKind` + `originId` 字段，并提供按这两个字段去重检索的 API（或可通过 `ctx.issues` 列表 + 客户端过滤实现）。
- 假设 `ctx.secrets` 已支持 token 类 secret 的存取。
- 假设插件可以以 `toolbarButton` 槽位 + `entityTypes: ["project"]` 注册到 project 详情页，且组件能拿到 `context.entityId` 作为 projectId、`context.companyId` 作为 companyId。
- 假设 Notion API 的 Database 查询 + Page block 读取在标准 OAuth 内部集成 token 下可用。
- 假设 MVP 只走 `file:` 本地安装到本机 Paperclip，不发布到 npm。仓库需保留 `package.json` 现有 publishConfig 结构（保持未来可发版的可能性），但 MVP 不写发布脚本、不做 CI 发版。

## Outstanding Questions

### Resolve Before Planning

（无 —— 所有产品决策已闭合）

### Deferred to Planning

- [Affects R5][Technical] 用什么 API 高效检索"当前 company 下 originKind=X + originId=Y 的 issue 是否存在"：是 `ctx.issues` 提供的查询接口，还是需要先 list 后过滤？规划时需查 SDK 实际能力。
- [Affects R4][Needs research] Notion block → Markdown 的转换：用 `notion-to-md` 这类社区库还是手写 minimal converter？涉及社区包许可、维护活跃度、对插件 bundle size 的影响。
- [Affects R10][Technical] toolbarButton 点击后摘要展示在哪：plugin 自身打开的 modal、host 提供的 toast、还是 launcher 的 hostOverlay？规划时根据 SDK 现有 launcher 能力定。
- [Affects R7][Technical] checklist 子 issue 的 `originId` 怎么定（避免与父 issue 撞车）：候选 `<page-id>:<block-id>`，规划时确认 block-id 在 Notion 是稳定的。
- [Affects R13][Needs research] Notion API 的 `databases/query` filter 语法对 status / select / multi_select / formula property 的差异：MVP 仅按 status property 简化为 "name + value"，规划时确认对 "Status" 类型 vs "Select" 类型是否需要不同 payload。

## Next Steps

→ `/ce:plan` for structured implementation planning
