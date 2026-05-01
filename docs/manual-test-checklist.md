# Manual verification checklist

Use this checklist after `file:` installing the plugin into a local Paperclip instance
to validate the four MVP acceptance scenarios from
`docs/brainstorms/2026-05-01-notion-sync-mvp-requirements.md`.

## Prerequisites

- Paperclip instance running on `127.0.0.1:3100`
- Plugin installed via `curl … /api/plugins/install` (see README)
- A Notion Database with a `Status` property (or an equivalent status-type property),
  including values such as `Ready`, `Draft`, `Archived`
- Notion integration token stored as a Paperclip secret and referenced in plugin settings

## S1 — Filter and import

1. In Notion, prepare ≥5 Pages with `Status = Ready` and ≥3 with other status values.
2. Open a Paperclip project detail page; click **Sync from Notion**.
3. Wait for the button label to change from `Syncing…` back to `Sync from Notion`.

**Expected:**
- Status text reads `Created 5 · Skipped 0 · Failed 0`.
- Exactly 5 issues exist in this project, each with `originId` matching one of the Ready
  pages. Non-Ready pages produced no issues.
- Each issue's description ends with `[Source on Notion](<page-url>)`.

## S2 — Agent can pick up new issues

1. Immediately after S1, have a Paperclip agent attempt checkout on one of the new
   issues (or wait for an agent that auto-claims by default).

**Expected:**
- The agent acquires the issue without errors about missing description / fields.

## S3 — Idempotent re-sync

1. Without changing anything in Notion, click **Sync from Notion** again twice.

**Expected:**
- Each click produces `Created 0 · Skipped 5 · Failed 0`.
- Total project issue count remains 5.

## S4 — Partial failure tolerance

1. In Notion, take one Ready page and simulate a failure (e.g. revoke the integration's
   access to that single page, or add a property/block the plugin will reject during
   block fetch).
2. Click **Sync from Notion**.

**Expected:**
- Status text shows `Failed: 1` (and `First failed: <page-id>` in the detail line).
- The remaining 4 Ready pages still produce issues.
- Subsequent clicks (after fixing the bad page) recover the missing issue without
  duplicating the others.

## Settings gating

1. Clear `readyValue` in plugin settings. Reload the project page.

**Expected:**
- The toolbar button is disabled. Hovering shows a tooltip listing missing fields,
  including `readyValue`.
- Restoring `readyValue` re-enables the button.
