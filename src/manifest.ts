import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";

const manifest: PaperclipPluginManifestV1 = {
  id: "spx.paperclip-plugin-notion-sync",
  apiVersion: 1,
  version: "0.1.0",
  displayName: "Notion Sync",
  description: "Pull requirements from Notion, break them into tasks, and create Paperclip issues",
  author: "klin.foc@speedx.io",
  categories: ["connector"],
  capabilities: [
    "events.subscribe",
    "plugin.state.read",
    "plugin.state.write"
  ],
  entrypoints: {
    worker: "./dist/worker.js",
    ui: "./dist/ui"
  },
  ui: {
    slots: [
      {
        type: "dashboardWidget",
        id: "health-widget",
        displayName: "Notion Sync Health",
        exportName: "DashboardWidget"
      }
    ]
  }
};

export default manifest;
