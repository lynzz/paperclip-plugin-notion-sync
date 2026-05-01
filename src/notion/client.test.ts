import { describe, expect, it, vi } from "vitest";
import { NotionApiError, NotionClient, type FetchLike, type HttpResponseLike } from "./client.js";
import { buildStatusFilter, type NotionBlocksResponse, type NotionDatabaseQueryResponse } from "./types.js";

function jsonResponse(body: unknown, status = 200): HttpResponseLike {
  return { status, body: JSON.stringify(body) };
}

function makeClient(handler: FetchLike, opts: { rateLimitMs?: number } = {}) {
  return new NotionClient({
    token: "secret_test",
    fetch: handler,
    rateLimitMs: opts.rateLimitMs ?? 0
  });
}

describe("NotionClient.queryDatabase", () => {
  it("posts to databases/{id}/query with filter and returns results", async () => {
    const calls: Array<{ url: string; init: Parameters<FetchLike>[1] }> = [];
    const fake: FetchLike = async (url, init) => {
      calls.push({ url, init });
      const body: NotionDatabaseQueryResponse = {
        results: [
          { id: "p1", url: "https://notion.so/p1", properties: {} },
          { id: "p2", url: "https://notion.so/p2", properties: {} }
        ],
        has_more: false,
        next_cursor: null
      };
      return jsonResponse(body);
    };
    const client = makeClient(fake);
    const pages = await client.queryDatabase("db_123", buildStatusFilter("Status", "Ready"));

    expect(pages).toHaveLength(2);
    expect(pages[0].id).toBe("p1");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.notion.com/v1/databases/db_123/query");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers["Notion-Version"]).toBe("2022-06-28");
    expect(calls[0].init.headers["Authorization"]).toBe("Bearer secret_test");
    expect(JSON.parse(calls[0].init.body!)).toEqual({
      filter: { property: "Status", status: { equals: "Ready" } }
    });
  });

  it("warns but does not paginate when has_more is true", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fake: FetchLike = async () =>
      jsonResponse({
        results: [{ id: "p1", url: "u", properties: {} }],
        has_more: true,
        next_cursor: "cur"
      } satisfies NotionDatabaseQueryResponse);
    const client = makeClient(fake);
    const pages = await client.queryDatabase("db", buildStatusFilter("Status", "Ready"));
    expect(pages).toHaveLength(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("NotionClient.fetchAllBlocks", () => {
  it("paginates through has_more/next_cursor and concatenates results", async () => {
    const responses: NotionBlocksResponse[] = [
      {
        results: [{ id: "b1", type: "paragraph" }],
        has_more: true,
        next_cursor: "cursor-1"
      },
      {
        results: [{ id: "b2", type: "paragraph" }],
        has_more: false,
        next_cursor: null
      }
    ];
    const calls: string[] = [];
    let i = 0;
    const fake: FetchLike = async (url) => {
      calls.push(url);
      return jsonResponse(responses[i++]);
    };
    const client = makeClient(fake);
    const blocks = await client.fetchAllBlocks("page_abc");
    expect(blocks.map((b) => b.id)).toEqual(["b1", "b2"]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("/blocks/page_abc/children");
    expect(calls[1]).toContain("start_cursor=cursor-1");
  });
});

describe("NotionClient rate limiting", () => {
  it("waits at least rateLimitMs between consecutive requests", async () => {
    let now = 0;
    const sleeps: number[] = [];
    const sleep = async (ms: number) => {
      sleeps.push(ms);
      now += ms;
    };
    const fake: FetchLike = async () =>
      jsonResponse({ results: [], has_more: false, next_cursor: null } satisfies NotionDatabaseQueryResponse);
    const client = new NotionClient({
      token: "t",
      fetch: fake,
      now: () => now,
      sleep,
      rateLimitMs: 350
    });
    await client.queryDatabase("db", buildStatusFilter("Status", "Ready"));
    // simulate that no wall-clock time passes between calls
    await client.queryDatabase("db", buildStatusFilter("Status", "Ready"));
    // first call: 350 - (0 - 0) = 350 wait. second: now=350, lastCallAt=350 → 350 wait again.
    expect(sleeps).toEqual([350, 350]);
  });
});

describe("NotionClient error handling", () => {
  it("throws NotionApiError(401, 'unauthorized') on 401", async () => {
    const fake: FetchLike = async () => ({
      status: 401,
      body: JSON.stringify({ code: "unauthorized", message: "API token is invalid." })
    });
    const client = makeClient(fake);
    await expect(client.queryDatabase("db", buildStatusFilter("Status", "Ready"))).rejects.toMatchObject({
      name: "NotionApiError",
      status: 401,
      code: "unauthorized"
    });
  });

  it("throws NotionApiError(429) on rate limit and does not retry internally", async () => {
    let calls = 0;
    const fake: FetchLike = async () => {
      calls++;
      return { status: 429, body: JSON.stringify({ code: "rate_limited", message: "slow down" }) };
    };
    const client = makeClient(fake);
    await expect(client.fetchAllBlocks("page_x")).rejects.toMatchObject({
      status: 429,
      code: "rate_limited",
      pageId: "page_x"
    });
    expect(calls).toBe(1);
  });

  it("falls back to default code mapping when error body is missing", async () => {
    const fake: FetchLike = async () => ({ status: 500, statusText: "Internal" });
    const client = makeClient(fake);
    const err: NotionApiError = await client
      .queryDatabase("db", buildStatusFilter("Status", "Ready"))
      .then(() => { throw new Error("expected throw"); })
      .catch((e: NotionApiError) => e);
    expect(err).toBeInstanceOf(NotionApiError);
    expect(err.status).toBe(500);
    expect(err.code).toBe("server_error");
  });
});

describe("buildStatusFilter", () => {
  it("returns the documented payload shape", () => {
    expect(buildStatusFilter("Status", "Ready")).toEqual({
      property: "Status",
      status: { equals: "Ready" }
    });
  });
});
