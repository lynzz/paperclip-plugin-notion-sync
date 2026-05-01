import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestHarness } from "@paperclipai/plugin-sdk/testing";
import manifest, { ORIGIN_KIND } from "../src/manifest.js";
import plugin from "../src/worker.js";
import type { SyncSummary } from "../src/sync.js";
import type { NotionBlocksResponse, NotionDatabaseQueryResponse, NotionPage } from "../src/notion/types.js";

interface NotionFixture {
  pages: NotionPage[];
  blocks: Record<string, NotionBlocksResponse>;
  failPages?: Set<string>;
}

function makePage(id: string, title: string): NotionPage {
  return {
    id,
    url: `https://notion.so/${id}`,
    properties: {
      Name: { id: "title", type: "title", title: [{ plain_text: title }] }
    }
  };
}

function fixtureFor(pages: NotionPage[], failed: string[] = []): NotionFixture {
  const blocks: Record<string, NotionBlocksResponse> = {};
  for (const p of pages) {
    blocks[p.id] = {
      results: [{ id: `b-${p.id}`, type: "paragraph", paragraph: { rich_text: [{ plain_text: `body of ${p.id}` }] } }],
      has_more: false,
      next_cursor: null
    };
  }
  return { pages, blocks, failPages: new Set(failed) };
}

function installFakeFetch(fixture: NotionFixture) {
  const fakeFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = typeof url === "string" ? url : url.toString();
    const method = init?.method ?? "GET";
    if (u.includes("/databases/") && method === "POST") {
      const body: NotionDatabaseQueryResponse = {
        results: fixture.pages,
        has_more: false,
        next_cursor: null
      };
      return new Response(JSON.stringify(body), { status: 200 });
    }
    if (u.includes("/blocks/")) {
      const m = u.match(/\/blocks\/([^/?]+)\/children/);
      const pageId = m ? decodeURIComponent(m[1]) : "";
      if (fixture.failPages?.has(pageId)) {
        return new Response(JSON.stringify({ code: "server_error", message: "boom" }), { status: 500 });
      }
      const resp = fixture.blocks[pageId] ?? { results: [], has_more: false, next_cursor: null };
      return new Response(JSON.stringify(resp), { status: 200 });
    }
    return new Response(JSON.stringify({ code: "not_found", message: "no fixture" }), { status: 404 });
  });
  vi.stubGlobal("fetch", fakeFetch);
  return fakeFetch;
}

const baseConfig = {
  notionTokenRef: "secret://notion",
  databaseId: "db_main",
  statusPropertyName: "Status",
  readyValue: "Ready",
  breakdownMode: "none"
};

function buildHarness() {
  const harness = createTestHarness({
    manifest,
    capabilities: manifest.capabilities,
    config: baseConfig
  });
  // Override host fetch to bypass the harness's per-call setTimeout-driven 350ms gate by
  // installing rate-limited override at the module factory level: we just keep the default
  // 350ms in the worker, which means the integration test takes ~1s for 5 pages. Acceptable.
  return harness;
}

describe("notion-sync plugin (integration via harness)", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("S1: imports only Ready pages and assigns originKind+originId", async () => {
    // 5 Ready + 3 distractors (distractors filtered out by Notion API server-side; our fake fetch
    // already only returns the 5 ready pages because the host applies the filter remotely).
    const ready = [1, 2, 3, 4, 5].map((n) => makePage(`p${n}`, `Req ${n}`));
    installFakeFetch(fixtureFor(ready));

    const harness = buildHarness();
    await plugin.definition.setup(harness.ctx);

    const summary = await harness.performAction<SyncSummary>("sync-project", {
      projectId: "proj_demo",
      companyId: "co_demo"
    });

    expect(summary.created).toBe(5);
    expect(summary.skipped).toBe(0);
    expect(summary.failed).toEqual([]);

    const stored = await harness.ctx.issues.list({
      companyId: "co_demo",
      projectId: "proj_demo",
      originKind: ORIGIN_KIND
    });
    expect(stored).toHaveLength(5);
    expect(stored.map((i) => i.originId).sort()).toEqual(["p1", "p2", "p3", "p4", "p5"]);
  }, 15000);

  it("S2: created issues have non-empty descriptions with Notion source link", async () => {
    installFakeFetch(fixtureFor([makePage("p1", "First")]));
    const harness = buildHarness();
    await plugin.definition.setup(harness.ctx);

    await harness.performAction<SyncSummary>("sync-project", {
      projectId: "proj_demo",
      companyId: "co_demo"
    });
    const issues = await harness.ctx.issues.list({
      companyId: "co_demo",
      projectId: "proj_demo",
      originKind: ORIGIN_KIND
    });
    expect(issues[0].description).toBeTruthy();
    expect(issues[0].description).toContain("[Source on Notion](https://notion.so/p1)");
  }, 10000);

  it("S3: re-running sync is idempotent — issue total does not grow", async () => {
    const pages = [makePage("p1", "First"), makePage("p2", "Second")];
    installFakeFetch(fixtureFor(pages));
    const harness = buildHarness();
    await plugin.definition.setup(harness.ctx);

    await harness.performAction<SyncSummary>("sync-project", { projectId: "proj_demo", companyId: "co_demo" });
    const second = await harness.performAction<SyncSummary>("sync-project", { projectId: "proj_demo", companyId: "co_demo" });
    const third = await harness.performAction<SyncSummary>("sync-project", { projectId: "proj_demo", companyId: "co_demo" });

    expect(second).toMatchObject({ created: 0, skipped: 2, failed: [] });
    expect(third).toMatchObject({ created: 0, skipped: 2, failed: [] });
    const issues = await harness.ctx.issues.list({
      companyId: "co_demo",
      projectId: "proj_demo",
      originKind: ORIGIN_KIND
    });
    expect(issues).toHaveLength(2);
  }, 15000);

  it("S4: a single bad page is reported in failed[] and other pages still import", async () => {
    const pages = [makePage("p1", "ok1"), makePage("p2", "boom"), makePage("p3", "ok3")];
    installFakeFetch(fixtureFor(pages, ["p2"]));
    const harness = buildHarness();
    await plugin.definition.setup(harness.ctx);

    const summary = await harness.performAction<SyncSummary>("sync-project", {
      projectId: "proj_demo",
      companyId: "co_demo"
    });

    expect(summary.created).toBe(2);
    expect(summary.failed).toHaveLength(1);
    expect(summary.failed[0].pageId).toBe("p2");
    const issues = await harness.ctx.issues.list({
      companyId: "co_demo",
      projectId: "proj_demo",
      originKind: ORIGIN_KIND
    });
    expect(issues.map((i) => i.originId).sort()).toEqual(["p1", "p3"]);
  }, 15000);

  it("settings-readiness reports missing fields when config is incomplete", async () => {
    installFakeFetch(fixtureFor([]));
    const harness = createTestHarness({
      manifest,
      capabilities: manifest.capabilities,
      config: { ...baseConfig, readyValue: "" }
    });
    await plugin.definition.setup(harness.ctx);
    const result = await harness.getData<{ ready: boolean; missing: string[] }>("settings-readiness");
    expect(result.ready).toBe(false);
    expect(result.missing).toContain("readyValue");
  });
});
