# Notion Sync

A Paperclip plugin that imports requirement Pages from a Notion Database into a Paperclip
project as issues, on demand. One-way sync (Notion → Paperclip), triggered manually from a
project toolbar button.

- Trigger: `Sync from Notion` button on a project detail page
- Filter: a single status property (configurable name + ready value) — pages outside
  that filter are never imported
- Idempotent: existing issues are matched by `originKind = plugin:spx.paperclip-plugin-notion-sync`
  and `originId = <notion-page-uuid>` and skipped on re-run
- Failure-tolerant: a bad page is recorded in `Failed: K` while others continue

## Settings

The plugin renders a host-managed settings form from `instanceConfigSchema`. Fields:

| Field | Required | Description |
|-------|----------|-------------|
| `notionTokenRef` | yes | Reference to a stored secret containing the Notion integration token. Resolved at runtime via `ctx.secrets`; never persisted in plugin state. |
| `databaseId` | yes | UUID of the Notion Database to read from. |
| `statusPropertyName` | yes | Name of the status property used to filter ready Pages (e.g. `Status`). The button stays disabled until this is set. |
| `readyValue` | yes | The status value that marks a Page as ready (e.g. `Ready`). |
| `breakdownMode` | optional, default `none` | One of `none` / `checklist` / `llm`. **MVP only implements `none`**; selecting `checklist` or `llm` still syncs 1:1 and emits a warning in the summary. |
| `breakdownAgentId` | required only when `breakdownMode = "llm"` | Reserved for the future LLM breakdown mode. |

Settings are **instance-level** — single-company assumption. Multi-company support is
out of scope for the MVP.

## Notion integration setup

1. In Notion, create an internal integration (Settings → Integrations → New) and copy
   the secret token.
2. Open the target Database, click `…` → `Add connections`, and grant access to that
   integration.
3. Make sure the Database has a status-type property (e.g. `Status`) with a value such
   as `Ready` you intend to use as the import gate.
4. Store the Notion token in Paperclip's secret store and copy the secret reference
   into the plugin settings (`notionTokenRef`).

## Install into a local Paperclip instance

The MVP is distributed via `file:` install only.

```bash
curl -X POST http://127.0.0.1:3100/api/plugins/install \
  -H "Content-Type: application/json" \
  -d '{"packageName":"/Users/lzz/github/paperclip-plugin-notion-sync","isLocalPath":true}'
```

After install, configure settings (above), then open any project detail page —
`Sync from Notion` appears in the toolbar.

## Development

```bash
pnpm install         # restores tarball-resolved SDK
pnpm dev             # esbuild watch
pnpm dev:ui          # local dev server with UI hot-reload
pnpm test            # full vitest suite
pnpm typecheck       # tsc --noEmit
pnpm build           # one-shot worker / manifest / UI build
```

The SDK is snapshotted into `.paperclip-sdk/*.tgz` (gitignored) from a local Paperclip
checkout at `/Users/lzz/superset/paperclip/feat-plugin-notion-sync/packages/plugins/sdk`.
On a fresh clone, regenerate those tarballs via `@paperclipai/create-paperclip-plugin`
or by `pnpm pack`-ing the `sdk` and `shared` packages directly.

### Manual verification checklist

See `docs/manual-test-checklist.md` for the S1–S4 acceptance scenarios.

## Known limits (MVP)

- One-way only (no write-back to Notion)
- No incremental update: an already-imported page is skipped, even if its content changes
- No cron / webhook / streams — manual trigger only
- One Database per instance, one company per instance
- Field mapping is title + body only; `status` / `priority` / `assignee` use Paperclip
  defaults
- `breakdownMode` `checklist` / `llm` are placeholders (sync still runs as 1:1 with a
  warning)
- A Page deleted from Paperclip is re-created on the next sync — manage scope by changing
  the page's status in Notion
- Notion API calls are serial with a static 350ms gap (no exponential backoff)
- Block → Markdown covers `paragraph / heading_1-3 / bulleted_list_item /
  numbered_list_item / to_do / quote / code`; other types render as
  `> _[unsupported block: <type>]_`
- Database results above the first page are not paginated (a `console.warn` is logged);
  raise a follow-up issue if you exceed ~100 ready pages
- Distributed only via `file:` install; not published to npm

## Build options

- `pnpm build` uses esbuild presets from `@paperclipai/plugin-sdk/bundlers`.
- `pnpm build:rollup` uses rollup presets from the same SDK.
