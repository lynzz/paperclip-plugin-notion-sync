# CLAUDE.md

> 工作流（OpenSpec × Compound Engineering）参考 skill: `spx-opsx-ce-workflow`

## 项目身份

- **包名**: `@spx/paperclip-plugin-notion-sync`
- **类型**: Paperclip 插件（独立仓库，非 paperclip monorepo 子包）
- **作用**: 从 Notion Database 拉需求 → 在 Paperclip project 详情页 toolbarButton 一键导入为 issue
- **当前阶段**: Brainstorm 已完成，待进入 `/compound-engineering:ce-plan`

## 必读文档

进入实现前先读这两份：

1. `docs/brainstorms/2026-05-01-notion-sync-mvp-requirements.md` — MVP 需求与决策（17 条 R 项 + 4 条 S 标准）
2. Paperclip 插件 SDK 参考 — `/Users/lzz/superset/paperclip/feat-plugin-notion-sync/packages/plugins/sdk/README.md`（外部路径，本仓库无副本）

## 仓库依赖关系

- 本仓库**不在 paperclip monorepo 内**。SDK 通过 `.paperclip-sdk/*.tgz` 本地快照解析（gitignored，由 `create-paperclip-plugin` 脚手架生成）
- Paperclip 工作树位于 `/Users/lzz/superset/paperclip/feat-plugin-notion-sync/`，运行实例期望端口 3100/3101
- SDK 未发 npm 前，刷新 SDK 快照需重跑脚手架的 SDK pack 步骤

## 关键技术决策（已锁定，规划/实现时遵循）

- **单向同步**：Notion → Paperclip，不回写
- **触发**：仅 `toolbarButton` 槽 + `entityTypes: ["project"]`，无 cron / webhook
- **幂等键**：`originKind=plugin:spx.paperclip-plugin-notion-sync` + `originId=<notion-page-uuid>`
- **过滤必填**：settings 的 `statusPropertyName` + `readyValue` 缺失则按钮禁用
- **限速**：Notion API 调用串行 + 静态 `sleep 350ms`，不读响应头、不指数退避
- **Block 转换**：仅 `paragraph / heading_1-3 / bulleted_list_item / numbered_list_item / to_do / quote / code` 转 Markdown，其余占位
- **同步态 UX**：阻塞，不接 `ctx.streams`；按钮 disable + 完成弹摘要
- **作用域**：插件 settings 为 instance-level（单 company 假设）
- **分发**：MVP 仅 `file:` 本地安装，不发 npm

## 必填 capabilities（manifest）

```ts
capabilities: [
  "issues.read",       // 幂等去重检索已存在 issue
  "issues.create",     // 创建 issue
  "ui.action.register",// toolbarButton
  "http.outbound",     // 调 Notion API
  "secrets.read-ref",  // Notion API token
  "instance.settings.register", // 配置 Database ID / filter / 拆解模式
  "plugin.state.read", // （视实现需要）
  "plugin.state.write",// （视实现需要）
]
```

## 常用命令

```sh
pnpm install           # 首次或恢复 .paperclip-sdk/ 后
pnpm build             # esbuild 一次性产出 worker / manifest / ui
pnpm dev               # esbuild watch
pnpm dev:ui            # 本地 UI 预览（hot-reload）
pnpm test              # vitest
pnpm typecheck         # tsc --noEmit
```

本地装入 Paperclip：在 paperclip 实例的 `~/.paperclip/adapter-plugins.json`（或对应配置）以 `file:/Users/lzz/github/paperclip-plugin-notion-sync` 引用。

## Gotchas

- `.paperclip-sdk/*.tgz` 是本地构建产物（gitignored）。新机器 clone 后需重新生成：跑 `@paperclipai/create-paperclip-plugin` 的 SDK pack 流程，或手工 `pnpm pack` paperclip 仓库的 sdk + shared 包后放入此目录
- Notion API 速率：默认 3 req/s。R15 用 350ms 静态 sleep 兜底，**不要**改成并发
- Notion `databases/query` 的 filter 对 `status` vs `select` property 类型 payload 不同 — 规划时确认（见 Deferred）
- 本仓库 git 历史从脚手架 commit 起步，不要 force-push / rebase 公开分支
