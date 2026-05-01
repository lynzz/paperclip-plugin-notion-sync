import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";

export const PLUGIN_ID = "spx.paperclip-plugin-notion-sync";
export const ORIGIN_KIND = `plugin:${PLUGIN_ID}` as const;

const manifest: PaperclipPluginManifestV1 = {
  id: PLUGIN_ID,
  apiVersion: 1,
  version: "0.1.0",
  displayName: "Notion Sync",
  description: "Pull requirements from Notion, break them into tasks, and create Paperclip issues",
  author: "klin.foc@speedx.io",
  categories: ["connector"],
  capabilities: [
    "issues.read",
    "issues.create",
    "ui.action.register",
    "http.outbound",
    "secrets.read-ref",
    "instance.settings.register",
    "plugin.state.read",
    "plugin.state.write"
  ],
  entrypoints: {
    worker: "./dist/worker.js",
    ui: "./dist/ui"
  },
  instanceConfigSchema: {
    type: "object",
    required: ["databaseId", "statusPropertyName", "readyValue", "notionTokenRef"],
    properties: {
      notionTokenRef: {
        type: "string",
        title: "Notion API Token (secret reference)",
        description: "Reference to a stored secret containing the Notion integration token. Resolved at runtime via ctx.secrets."
      },
      databaseId: {
        type: "string",
        title: "Notion Database ID",
        description: "UUID of the Notion Database to sync from."
      },
      statusPropertyName: {
        type: "string",
        title: "Status property name",
        description: "Name of the status-type property in the Notion Database used to filter ready requirements (e.g. \"Status\").",
        default: ""
      },
      readyValue: {
        type: "string",
        title: "Ready value",
        description: "Value of the status property that marks a Page as ready to import (e.g. \"Ready\"). Pages with other values are ignored.",
        default: ""
      },
      breakdownMode: {
        type: "string",
        title: "Breakdown mode",
        description: "How to split a Notion Page into Paperclip issues. MVP only implements \"none\"; \"checklist\" and \"llm\" are reserved for later releases and currently behave like \"none\".",
        enum: ["none", "checklist", "llm"],
        default: "none"
      },
      breakdownAgentId: {
        type: "string",
        title: "Breakdown agent ID",
        description: "Required only when breakdownMode is \"llm\". Reserved for future use."
      }
    },
    additionalProperties: false
  } as PaperclipPluginManifestV1["instanceConfigSchema"],
  ui: {
    slots: [
      {
        type: "toolbarButton",
        id: "sync-project",
        displayName: "Sync from Notion",
        exportName: "SyncToolbarButton",
        entityTypes: ["project"]
      }
    ]
  }
};

export default manifest;
