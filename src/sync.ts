import { ORIGIN_KIND } from "./manifest.js";
import { NotionApiError, NotionClient, type FetchLike } from "./notion/client.js";
import { appendSourceLink, blocksToMarkdown } from "./notion/markdown.js";
import { buildStatusFilter, type NotionPage, type NotionTitleProperty } from "./notion/types.js";

export interface SyncSettings {
  notionTokenRef?: string;
  databaseId?: string;
  statusPropertyName?: string;
  readyValue?: string;
  breakdownMode?: "none" | "checklist" | "llm";
  breakdownAgentId?: string;
  [key: string]: unknown;
}

export interface SyncFailure {
  pageId: string;
  message: string;
}

export interface SyncSummary {
  created: number;
  skipped: number;
  failed: SyncFailure[];
  warning?: string;
}

export interface SyncDeps {
  config: { get(): Promise<Record<string, unknown>> };
  secrets: { resolve(ref: string): Promise<string> };
  http: { fetch: FetchLike };
  issues: {
    list(input: {
      companyId: string;
      projectId?: string;
      originKind?: string;
      originId?: string;
    }): Promise<unknown[]>;
    create(input: {
      companyId: string;
      projectId?: string;
      title: string;
      description?: string;
      originKind?: string;
      originId?: string;
    }): Promise<unknown>;
  };
  logger?: {
    info: (msg: string, meta?: Record<string, unknown>) => void;
    error: (msg: string, meta?: Record<string, unknown>) => void;
  };
  /** Optional NotionClient factory; tests inject a stub. */
  createNotionClient?: (token: string, fetch: FetchLike) => NotionClient;
  /** Override the per-call gate (default 350ms). Tests set to 0 for speed. */
  rateLimitMs?: number;
}

export interface SyncParams {
  projectId: string;
  companyId: string;
}

export class SettingsError extends Error {
  readonly missing: string[];
  constructor(missing: string[]) {
    super(`Notion sync settings incomplete: missing ${missing.join(", ")}`);
    this.name = "SettingsError";
    this.missing = missing;
  }
}

export function checkSettings(raw: Record<string, unknown>): { ready: boolean; missing: string[] } {
  const cfg = raw as SyncSettings;
  const missing: string[] = [];
  if (!cfg.notionTokenRef) missing.push("notionTokenRef");
  if (!cfg.databaseId) missing.push("databaseId");
  if (!cfg.statusPropertyName) missing.push("statusPropertyName");
  if (!cfg.readyValue) missing.push("readyValue");
  if (cfg.breakdownMode === "llm" && !cfg.breakdownAgentId) missing.push("breakdownAgentId");
  return { ready: missing.length === 0, missing };
}

export async function syncProject(deps: SyncDeps, params: SyncParams): Promise<SyncSummary> {
  const raw = await deps.config.get();
  const cfg = raw as SyncSettings;
  const { ready, missing } = checkSettings(raw);
  if (!ready) throw new SettingsError(missing);

  const token = await deps.secrets.resolve(cfg.notionTokenRef!);
  const client = deps.createNotionClient
    ? deps.createNotionClient(token, deps.http.fetch)
    : new NotionClient({ token, fetch: deps.http.fetch, rateLimitMs: deps.rateLimitMs });

  const filter = buildStatusFilter(cfg.statusPropertyName!, cfg.readyValue!);
  const pages = await client.queryDatabase(cfg.databaseId!, filter);

  const summary: SyncSummary = { created: 0, skipped: 0, failed: [] };

  for (const page of pages) {
    try {
      const existing = await deps.issues.list({
        companyId: params.companyId,
        projectId: params.projectId,
        originKind: ORIGIN_KIND,
        originId: page.id
      });
      if (existing.length > 0) {
        summary.skipped++;
        continue;
      }
      const blocks = await client.fetchAllBlocks(page.id);
      const body = appendSourceLink(blocksToMarkdown(blocks), page.url);
      const title = extractTitle(page);
      await deps.issues.create({
        companyId: params.companyId,
        projectId: params.projectId,
        title,
        description: body,
        originKind: ORIGIN_KIND,
        originId: page.id
      });
      summary.created++;
    } catch (err) {
      summary.failed.push({ pageId: page.id, message: errorMessage(err) });
    }
  }

  if (cfg.breakdownMode && cfg.breakdownMode !== "none") {
    summary.warning = `breakdownMode "${cfg.breakdownMode}" is not implemented yet; pages were synced as 1:1 (none).`;
  }

  return summary;
}

export function extractTitle(page: NotionPage): string {
  for (const prop of Object.values(page.properties)) {
    if (prop && prop.type === "title") {
      const titleProp = prop as NotionTitleProperty;
      const text = titleProp.title.map((seg) => seg.plain_text ?? "").join("").trim();
      if (text.length > 0) return text;
    }
  }
  return "(untitled)";
}

function errorMessage(err: unknown): string {
  if (err instanceof NotionApiError) return `${err.code}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}
