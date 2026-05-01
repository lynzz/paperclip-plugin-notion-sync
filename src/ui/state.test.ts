import { describe, expect, it } from "vitest";
import { computeButtonView, type ButtonPhase, type ReadinessState } from "./state.js";

const ready: ReadinessState = { ready: true };
const notReady: ReadinessState = { ready: false, missing: ["readyValue"] };

describe("computeButtonView", () => {
  it("idle + ready → enabled with default label", () => {
    const view = computeButtonView(ready, { kind: "idle" });
    expect(view).toMatchObject({ label: "Sync from Notion", disabled: false });
    expect(view.statusText).toBeUndefined();
  });

  it("running → disabled with Syncing label", () => {
    const view = computeButtonView(ready, { kind: "running" });
    expect(view).toMatchObject({ label: "Syncing...", disabled: true });
  });

  it("done with all created → status text counts", () => {
    const phase: ButtonPhase = {
      kind: "done",
      summary: { created: 5, skipped: 0, failed: [] }
    };
    const view = computeButtonView(ready, phase);
    expect(view.statusText).toBe("Created 5 · Skipped 0 · Failed 0");
    expect(view.disabled).toBe(false);
    expect(view.detailText).toBeUndefined();
  });

  it("not ready → disabled with tooltip listing missing fields", () => {
    const view = computeButtonView(notReady, { kind: "idle" });
    expect(view.disabled).toBe(true);
    expect(view.tooltip).toMatch(/missing.*readyValue/);
  });

  it("done with failures → exposes first failed pageId in detail text", () => {
    const phase: ButtonPhase = {
      kind: "done",
      summary: { created: 4, skipped: 0, failed: [{ pageId: "p2", message: "boom" }] }
    };
    const view = computeButtonView(ready, phase);
    expect(view.statusText).toBe("Created 4 · Skipped 0 · Failed 1");
    expect(view.detailText).toContain("p2");
  });

  it("done with warning → detail text mentions the warning", () => {
    const phase: ButtonPhase = {
      kind: "done",
      summary: {
        created: 2,
        skipped: 0,
        failed: [],
        warning: 'breakdownMode "checklist" is not implemented yet'
      }
    };
    const view = computeButtonView(ready, phase);
    expect(view.detailText).toMatch(/checklist/);
  });

  it("error phase surfaces error text and keeps button enabled", () => {
    const view = computeButtonView(ready, { kind: "error", message: "secret missing" });
    expect(view.disabled).toBe(false);
    expect(view.statusText).toMatch(/secret missing/);
    expect(view.isError).toBe(true);
  });

  it("readiness not yet loaded → disabled while loading", () => {
    const view = computeButtonView(undefined, { kind: "idle" });
    expect(view.disabled).toBe(true);
    expect(view.tooltip).toMatch(/Loading/);
  });
});
