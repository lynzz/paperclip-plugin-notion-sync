import { describe, expect, it, vi } from "vitest";
import { ORIGIN_KIND } from "../src/manifest.js";
import { SettingsError, syncProject, type SyncDeps } from "../src/sync.js";
import type { FetchLike, HttpResponseLike } from "../src/notion/client.js";
import type { NotionBlocksResponse, NotionDatabaseQueryResponse, NotionPage } from "../src/notion/types.js";

function makePage(id: string, title: string): NotionPage {
  return {
    id,
    url: `https://notion.so/${id}`,
    properties: {
      Name: {
        id: "title",
        type: "title",
        title: [{ plain_text: title }]
      }
    }
  };
}

function jsonResponse(body: unknown, status = 200): HttpResponseLike {
  return { status, body: JSON.stringify(body) };
}

interface FakeIssue {
  id: string;
  companyId: string;
  projectId?: string;
  originKind?: string;
  originId?: string;
  title: string;
  description?: string;
}

function makeFakeIssues() {
  const store: FakeIssue[] = [];
  let nextId = 1;
  return {
    store,
    api: {
      list: vi.fn(async (input: { companyId: string; projectId?: string; originKind?: string; originId?: string }) => {
        return store.filter(
          (i) =>
            i.companyId === input.companyId &&
            (input.projectId === undefined || i.projectId === input.projectId) &&
            (input.originKind === undefined || i.originKind === input.originKind) &&
            (input.originId === undefined || i.originId === input.originId)
        );
      }),
      create: vi.fn(async (input: FakeIssue) => {
        const issue = { ...input, id: `iss_${nextId++}` };
        store.push(issue);
        return issue;
      })
    }
  };
}

interface FakeNotionConfig {
  pages: NotionPage[];
  blocks: Record<string, NotionBlocksResponse[]>;
  /** Page IDs that should fail when fetching blocks. */
  blocksFail?: Record<string, number>;
}

function makeFakeFetch(notion: FakeNotionConfig): FetchLike {
  return async (url, init) => {
    if (url.includes("/databases/") && init.method === "POST") {
      const body: NotionDatabaseQueryResponse = {
        results: notion.pages,
        has_more: false,
        next_cursor: null
      };
      return jsonResponse(body);
    }
    if (url.includes("/blocks/")) {
      const match = url.match(/\/blocks\/([^/?]+)\/children/);
      const pageId = match ? decodeURIComponent(match[1]) : "";
      if (notion.blocksFail && notion.blocksFail[pageId]) {
        return { status: notion.blocksFail[pageId], body: JSON.stringify({ code: "server_error", message: "boom" }) };
      }
      const responses = notion.blocks[pageId] ?? [
        { results: [], has_more: false, next_cursor: null }
      ];
      const cursor = new URL(url).searchParams.get("start_cursor");
      const idx = cursor ? responses.findIndex((r, i) => i > 0 && responses[i - 1].next_cursor === cursor) : 0;
      return jsonResponse(responses[idx] ?? responses[0]);
    }
    return { status: 404, body: JSON.stringify({ code: "not_found", message: "no fixture" }) };
  };
}

function makeDeps(opts: {
  config: Record<string, unknown>;
  notion: FakeNotionConfig;
  resolveFails?: boolean;
}): { deps: SyncDeps; issues: ReturnType<typeof makeFakeIssues> } {
  const issues = makeFakeIssues();
  return {
    issues,
    deps: {
      config: { get: async () => opts.config },
      secrets: {
        resolve: async (ref) => {
          if (opts.resolveFails) throw new Error(`secret missing: ${ref}`);
          return `resolved:${ref}`;
        }
      },
      http: { fetch: makeFakeFetch(opts.notion) },
      issues: issues.api,
      rateLimitMs: 0
    }
  };
}

const baseConfig = {
  notionTokenRef: "secret://notion",
  databaseId: "db_main",
  statusPropertyName: "Status",
  readyValue: "Ready",
  breakdownMode: "none"
};

describe("syncProject", () => {
  it("creates one issue per Notion page on the first run", async () => {
    const pages = [makePage("p1", "First"), makePage("p2", "Second")];
    const { deps, issues } = makeDeps({
      config: baseConfig,
      notion: {
        pages,
        blocks: {
          p1: [{ results: [{ id: "b1", type: "paragraph", paragraph: { rich_text: [{ plain_text: "body 1" }] } }], has_more: false, next_cursor: null }],
          p2: [{ results: [{ id: "b2", type: "paragraph", paragraph: { rich_text: [{ plain_text: "body 2" }] } }], has_more: false, next_cursor: null }]
        }
      }
    });

    const summary = await syncProject(deps, { projectId: "proj_1", companyId: "co_1" });

    expect(summary).toEqual({ created: 2, skipped: 0, failed: [] });
    expect(issues.api.create).toHaveBeenCalledTimes(2);
    expect(issues.store.map((i) => i.originId)).toEqual(["p1", "p2"]);
    expect(issues.store.every((i) => i.originKind === ORIGIN_KIND)).toBe(true);
    expect(issues.store[0].title).toBe("First");
    expect(issues.store[0].description).toContain("body 1");
    expect(issues.store[0].description).toContain("[Source on Notion](https://notion.so/p1)");
  });

  it("is idempotent: re-running skips pages already imported (R5, S3)", async () => {
    const pages = [makePage("p1", "First")];
    const fixture: FakeNotionConfig = {
      pages,
      blocks: { p1: [{ results: [], has_more: false, next_cursor: null }] }
    };
    const { deps, issues } = makeDeps({ config: baseConfig, notion: fixture });

    const first = await syncProject(deps, { projectId: "proj_1", companyId: "co_1" });
    const second = await syncProject(deps, { projectId: "proj_1", companyId: "co_1" });

    expect(first).toMatchObject({ created: 1, skipped: 0 });
    expect(second).toMatchObject({ created: 0, skipped: 1, failed: [] });
    expect(issues.store).toHaveLength(1);
  });

  it("throws SettingsError when readyValue is missing", async () => {
    const { deps } = makeDeps({
      config: { ...baseConfig, readyValue: "" },
      notion: { pages: [], blocks: {} }
    });
    await expect(syncProject(deps, { projectId: "p", companyId: "c" })).rejects.toBeInstanceOf(SettingsError);
  });

  it("tolerates per-page failures and continues (R5b, S4)", async () => {
    const pages = [makePage("p1", "ok1"), makePage("p2", "boom"), makePage("p3", "ok3")];
    const { deps, issues } = makeDeps({
      config: baseConfig,
      notion: {
        pages,
        blocks: {
          p1: [{ results: [], has_more: false, next_cursor: null }],
          p3: [{ results: [], has_more: false, next_cursor: null }]
        },
        blocksFail: { p2: 500 }
      }
    });

    const summary = await syncProject(deps, { projectId: "proj_1", companyId: "co_1" });

    expect(summary.created).toBe(2);
    expect(summary.skipped).toBe(0);
    expect(summary.failed).toHaveLength(1);
    expect(summary.failed[0].pageId).toBe("p2");
    expect(issues.store.map((i) => i.originId)).toEqual(["p1", "p3"]);
  });

  it("propagates secret resolution failure as a top-level error", async () => {
    const { deps } = makeDeps({
      config: baseConfig,
      notion: { pages: [], blocks: {} },
      resolveFails: true
    });
    await expect(syncProject(deps, { projectId: "p", companyId: "c" })).rejects.toThrow(/secret missing/);
  });

  it("emits warning when breakdownMode is checklist or llm but still syncs as 1:1", async () => {
    const pages = [makePage("p1", "x")];
    const { deps } = makeDeps({
      config: { ...baseConfig, breakdownMode: "checklist" },
      notion: {
        pages,
        blocks: { p1: [{ results: [], has_more: false, next_cursor: null }] }
      }
    });
    const summary = await syncProject(deps, { projectId: "p", companyId: "c" });
    expect(summary.created).toBe(1);
    expect(summary.warning).toMatch(/checklist/);
  });

  it("falls back to (untitled) when no title property has text", async () => {
    const page: NotionPage = {
      id: "p1",
      url: "https://notion.so/p1",
      properties: {
        Name: { id: "t", type: "title", title: [] }
      }
    };
    const { deps, issues } = makeDeps({
      config: baseConfig,
      notion: {
        pages: [page],
        blocks: { p1: [{ results: [], has_more: false, next_cursor: null }] }
      }
    });
    const summary = await syncProject(deps, { projectId: "p", companyId: "c" });
    expect(summary.created).toBe(1);
    expect(issues.store[0].title).toBe("(untitled)");
  });

  it("writes originKind+originId so the next list query finds the issue", async () => {
    const pages = [makePage("p1", "First")];
    const { deps, issues } = makeDeps({
      config: baseConfig,
      notion: {
        pages,
        blocks: { p1: [{ results: [], has_more: false, next_cursor: null }] }
      }
    });
    await syncProject(deps, { projectId: "proj_1", companyId: "co_1" });
    const found = await issues.api.list({
      companyId: "co_1",
      projectId: "proj_1",
      originKind: ORIGIN_KIND,
      originId: "p1"
    });
    expect(found).toHaveLength(1);
  });
});
