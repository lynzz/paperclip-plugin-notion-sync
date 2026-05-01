import { describe, expect, it } from "vitest";
import { appendSourceLink, blocksToMarkdown } from "./markdown.js";
import type { NotionBlock } from "./types.js";

const text = (plain: string, annotations: NotionBlock["paragraph"] extends infer _ ? Record<string, boolean> : never = {} as never) => ({
  plain_text: plain,
  annotations
});

describe("blocksToMarkdown", () => {
  it("renders a single paragraph as plain text", () => {
    const blocks: NotionBlock[] = [
      { id: "b", type: "paragraph", paragraph: { rich_text: [text("plain text")] } }
    ];
    expect(blocksToMarkdown(blocks)).toBe("plain text");
  });

  it("renders heading_2 followed by bulleted list", () => {
    const blocks: NotionBlock[] = [
      { id: "h", type: "heading_2", heading_2: { rich_text: [text("H")] } },
      { id: "l1", type: "bulleted_list_item", bulleted_list_item: { rich_text: [text("a")] } },
      { id: "l2", type: "bulleted_list_item", bulleted_list_item: { rich_text: [text("b")] } }
    ];
    expect(blocksToMarkdown(blocks)).toBe("## H\n\n- a\n\n- b");
  });

  it("renders to_do checked and unchecked", () => {
    const blocks: NotionBlock[] = [
      { id: "t1", type: "to_do", to_do: { rich_text: [text("done")], checked: true } },
      { id: "t2", type: "to_do", to_do: { rich_text: [text("todo")], checked: false } }
    ];
    expect(blocksToMarkdown(blocks)).toBe("- [x] done\n\n- [ ] todo");
  });

  it("renders code block with language fence and ignores annotations inside code", () => {
    const blocks: NotionBlock[] = [
      {
        id: "c",
        type: "code",
        code: {
          rich_text: [{ plain_text: "console.log('x')", annotations: { bold: true } }],
          language: "ts"
        }
      }
    ];
    expect(blocksToMarkdown(blocks)).toBe("```ts\nconsole.log('x')\n```");
  });

  it("renders rich_text bold + italic + code annotations", () => {
    const blocks: NotionBlock[] = [
      {
        id: "p",
        type: "paragraph",
        paragraph: {
          rich_text: [
            { plain_text: "b", annotations: { bold: true } },
            { plain_text: " and " },
            { plain_text: "i", annotations: { italic: true } },
            { plain_text: " and " },
            { plain_text: "c", annotations: { code: true } }
          ]
        }
      }
    ];
    expect(blocksToMarkdown(blocks)).toBe("**b** and *i* and `c`");
  });

  it("renders unsupported block as placeholder", () => {
    const blocks: NotionBlock[] = [{ id: "t", type: "table" }];
    expect(blocksToMarkdown(blocks)).toBe("> _[unsupported block: table]_");
  });

  it("returns empty string for empty input", () => {
    expect(blocksToMarkdown([])).toBe("");
  });

  it("renders quote with > prefix", () => {
    const blocks: NotionBlock[] = [
      { id: "q", type: "quote", quote: { rich_text: [text("careful")] } }
    ];
    expect(blocksToMarkdown(blocks)).toBe("> careful");
  });
});

describe("appendSourceLink", () => {
  it("appends source link with separator after non-empty body", () => {
    expect(appendSourceLink("body", "https://notion.so/x")).toBe(
      "body\n\n---\n[Source on Notion](https://notion.so/x)"
    );
  });

  it("does not add leading blank lines when body is empty", () => {
    expect(appendSourceLink("", "https://notion.so/x")).toBe(
      "---\n[Source on Notion](https://notion.so/x)"
    );
  });
});
