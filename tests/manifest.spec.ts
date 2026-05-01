import { describe, expect, it } from "vitest";
import manifest, { ORIGIN_KIND, PLUGIN_ID } from "../src/manifest.js";

describe("manifest", () => {
  it("has stable id and origin kind derived from id", () => {
    expect(PLUGIN_ID).toBe("spx.paperclip-plugin-notion-sync");
    expect(ORIGIN_KIND).toBe("plugin:spx.paperclip-plugin-notion-sync");
    expect(manifest.id).toBe(PLUGIN_ID);
  });

  it("declares a project-scoped toolbarButton slot", () => {
    expect(manifest.ui?.slots).toHaveLength(1);
    const slot = manifest.ui!.slots![0];
    expect(slot.type).toBe("toolbarButton");
    expect(slot.id).toBe("sync-project");
    expect(slot.exportName).toBe("SyncToolbarButton");
    expect((slot as { entityTypes?: string[] }).entityTypes).toEqual(["project"]);
  });

  it("declares all capabilities required by the MVP plan", () => {
    const required = [
      "issues.read",
      "issues.create",
      "ui.action.register",
      "http.outbound",
      "secrets.read-ref",
      "instance.settings.register"
    ];
    for (const cap of required) {
      expect(manifest.capabilities).toContain(cap);
    }
  });

  it("declares an instanceConfigSchema requiring filter fields", () => {
    const schema = manifest.instanceConfigSchema as
      | { type?: string; required?: string[]; properties?: Record<string, unknown> }
      | undefined;
    expect(schema).toBeTruthy();
    expect(schema!.type).toBe("object");
    expect(schema!.required).toEqual(
      expect.arrayContaining(["databaseId", "statusPropertyName", "readyValue", "notionTokenRef"])
    );
    expect(schema!.properties).toHaveProperty("breakdownMode");
  });
});
