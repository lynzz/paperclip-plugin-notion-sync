import type {
  NotionBlock,
  NotionBlocksResponse,
  NotionDatabaseQueryResponse,
  NotionPage,
  NotionStatusFilter
} from "./types.js";

const NOTION_API_BASE = "https://api.notion.com/v1";
const NOTION_VERSION = "2022-06-28";
const RATE_LIMIT_INTERVAL_MS = 350;

export interface HttpResponseLike {
  status: number;
  statusText?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface FetchLike {
  (url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<HttpResponseLike>;
}

export interface NotionClientOptions {
  token: string;
  fetch: FetchLike;
  /** Override for tests. Defaults to wall-clock time. */
  now?: () => number;
  /** Override for tests. Defaults to setTimeout-based sleep. */
  sleep?: (ms: number) => Promise<void>;
  /** Override the default 350ms gap between calls. Tests may set this to 0. */
  rateLimitMs?: number;
}

export class NotionApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly pageId?: string;

  constructor(status: number, code: string, message: string, pageId?: string) {
    super(message);
    this.name = "NotionApiError";
    this.status = status;
    this.code = code;
    this.pageId = pageId;
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class NotionClient {
  private readonly token: string;
  private readonly fetch: FetchLike;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly rateLimitMs: number;
  private lastCallAt = 0;

  constructor(options: NotionClientOptions) {
    this.token = options.token;
    this.fetch = options.fetch;
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
    this.rateLimitMs = options.rateLimitMs ?? RATE_LIMIT_INTERVAL_MS;
  }

  async queryDatabase(databaseId: string, filter: NotionStatusFilter): Promise<NotionPage[]> {
    const response = await this.request<NotionDatabaseQueryResponse>({
      method: "POST",
      path: `/databases/${encodeURIComponent(databaseId)}/query`,
      body: { filter }
    });
    if (response.has_more) {
      // MVP: surface a warning but don't paginate. Larger workspaces are out of scope (see plan U2).
      // Use console here intentionally; no logger is injected at this layer.
      // eslint-disable-next-line no-console
      console.warn(
        `[notion-sync] databases/query returned has_more=true for database ${databaseId}; only the first page is processed (MVP)`
      );
    }
    return response.results;
  }

  async fetchAllBlocks(pageId: string): Promise<NotionBlock[]> {
    const all: NotionBlock[] = [];
    let cursor: string | null = null;
    do {
      const path =
        `/blocks/${encodeURIComponent(pageId)}/children?page_size=100` +
        (cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : "");
      const response: NotionBlocksResponse = await this.request<NotionBlocksResponse>({
        method: "GET",
        path,
        pageId
      });
      all.push(...response.results);
      cursor = response.has_more ? response.next_cursor : null;
    } while (cursor);
    return all;
  }

  private async request<T>(opts: {
    method: string;
    path: string;
    body?: unknown;
    pageId?: string;
  }): Promise<T> {
    await this.gate();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json"
    };
    const response = await this.fetch(`${NOTION_API_BASE}${opts.path}`, {
      method: opts.method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    });
    if (response.status < 200 || response.status >= 300) {
      const { code, message } = parseError(response);
      throw new NotionApiError(response.status, code, message, opts.pageId);
    }
    if (!response.body) return {} as T;
    try {
      return JSON.parse(response.body) as T;
    } catch (err) {
      throw new NotionApiError(
        response.status,
        "invalid_json",
        `Notion returned non-JSON body: ${(err as Error).message}`,
        opts.pageId
      );
    }
  }

  private async gate(): Promise<void> {
    const now = this.now();
    const wait = this.rateLimitMs - (now - this.lastCallAt);
    if (wait > 0) await this.sleep(wait);
    this.lastCallAt = this.now();
  }
}

function parseError(response: HttpResponseLike): { code: string; message: string } {
  if (response.body) {
    try {
      const parsed = JSON.parse(response.body) as { code?: string; message?: string };
      if (parsed && (parsed.code || parsed.message)) {
        return {
          code: parsed.code ?? defaultCodeForStatus(response.status),
          message: parsed.message ?? `HTTP ${response.status}`
        };
      }
    } catch {
      // fall through to default mapping
    }
  }
  return {
    code: defaultCodeForStatus(response.status),
    message: response.statusText ? `HTTP ${response.status} ${response.statusText}` : `HTTP ${response.status}`
  };
}

function defaultCodeForStatus(status: number): string {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "http_error";
}
