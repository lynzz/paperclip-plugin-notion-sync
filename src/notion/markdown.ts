import type { NotionBlock, NotionRichText } from "./types.js";

const SUPPORTED_TYPES = new Set([
  "paragraph",
  "heading_1",
  "heading_2",
  "heading_3",
  "bulleted_list_item",
  "numbered_list_item",
  "to_do",
  "quote",
  "code"
]);

export function blocksToMarkdown(blocks: NotionBlock[]): string {
  const lines = blocks.map((block) => renderBlock(block)).filter((line) => line !== null) as string[];
  return lines.join("\n\n");
}

export function appendSourceLink(markdown: string, pageUrl: string): string {
  const trimmed = markdown.replace(/\s+$/u, "");
  const separator = trimmed.length > 0 ? `${trimmed}\n\n` : "";
  return `${separator}---\n[Source on Notion](${pageUrl})`;
}

function renderBlock(block: NotionBlock): string | null {
  if (!SUPPORTED_TYPES.has(block.type)) {
    return `> _[unsupported block: ${block.type}]_`;
  }

  switch (block.type) {
    case "paragraph":
      return renderRichText(block.paragraph?.rich_text ?? []);
    case "heading_1":
      return `# ${renderRichText(block.heading_1?.rich_text ?? [])}`;
    case "heading_2":
      return `## ${renderRichText(block.heading_2?.rich_text ?? [])}`;
    case "heading_3":
      return `### ${renderRichText(block.heading_3?.rich_text ?? [])}`;
    case "bulleted_list_item":
      return `- ${renderRichText(block.bulleted_list_item?.rich_text ?? [])}`;
    case "numbered_list_item":
      return `1. ${renderRichText(block.numbered_list_item?.rich_text ?? [])}`;
    case "to_do": {
      const checked = block.to_do?.checked ? "x" : " ";
      return `- [${checked}] ${renderRichText(block.to_do?.rich_text ?? [])}`;
    }
    case "quote":
      return `> ${renderRichText(block.quote?.rich_text ?? [])}`;
    case "code": {
      const language = block.code?.language ?? "";
      const text = renderRichText(block.code?.rich_text ?? [], { plainText: true });
      return `\`\`\`${language}\n${text}\n\`\`\``;
    }
    default:
      return null;
  }
}

function renderRichText(rt: NotionRichText[], opts: { plainText?: boolean } = {}): string {
  return rt.map((segment) => renderSegment(segment, opts.plainText ?? false)).join("");
}

function renderSegment(segment: NotionRichText, plainText: boolean): string {
  let text = segment.plain_text ?? "";
  if (plainText) return text;
  const ann = segment.annotations ?? {};
  if (ann.code) text = `\`${text}\``;
  if (ann.bold) text = `**${text}**`;
  if (ann.italic) text = `*${text}*`;
  return text;
}
