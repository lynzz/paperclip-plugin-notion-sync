/**
 * Minimal subset of Notion API response shapes used by the sync flow.
 * We only model the fields we actually read; unknown fields are tolerated.
 */

export interface NotionRichText {
  plain_text: string;
  annotations?: {
    bold?: boolean;
    italic?: boolean;
    code?: boolean;
    strikethrough?: boolean;
    underline?: boolean;
  };
  href?: string | null;
}

export interface NotionTitleProperty {
  id: string;
  type: "title";
  title: NotionRichText[];
}

export type NotionProperty = NotionTitleProperty | { id: string; type: string; [key: string]: unknown };

export interface NotionPage {
  id: string;
  url: string;
  properties: Record<string, NotionProperty>;
}

export interface NotionDatabaseQueryResponse {
  results: NotionPage[];
  has_more: boolean;
  next_cursor: string | null;
}

export type NotionBlockType =
  | "paragraph"
  | "heading_1"
  | "heading_2"
  | "heading_3"
  | "bulleted_list_item"
  | "numbered_list_item"
  | "to_do"
  | "quote"
  | "code"
  | string;

interface RichTextContainer {
  rich_text: NotionRichText[];
}

export interface NotionBlock {
  id: string;
  type: NotionBlockType;
  has_children?: boolean;
  paragraph?: RichTextContainer;
  heading_1?: RichTextContainer;
  heading_2?: RichTextContainer;
  heading_3?: RichTextContainer;
  bulleted_list_item?: RichTextContainer;
  numbered_list_item?: RichTextContainer;
  to_do?: RichTextContainer & { checked: boolean };
  quote?: RichTextContainer;
  code?: RichTextContainer & { language?: string };
  [key: string]: unknown;
}

export interface NotionBlocksResponse {
  results: NotionBlock[];
  has_more: boolean;
  next_cursor: string | null;
}

export interface NotionStatusFilter {
  property: string;
  status: { equals: string };
}

export function buildStatusFilter(propertyName: string, value: string): NotionStatusFilter {
  return { property: propertyName, status: { equals: value } };
}
