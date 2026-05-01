import type { SyncSummary } from "../sync.js";

export type ButtonPhase =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "done"; summary: SyncSummary }
  | { kind: "error"; message: string };

export interface ButtonView {
  label: string;
  disabled: boolean;
  tooltip?: string;
  statusText?: string;
  detailText?: string;
  isError?: boolean;
}

export interface ReadinessState {
  ready: boolean;
  missing?: string[];
}

export function computeButtonView(readiness: ReadinessState | undefined, phase: ButtonPhase): ButtonView {
  if (phase.kind === "running") {
    return { label: "Syncing...", disabled: true };
  }

  const settingsTooltip =
    readiness && !readiness.ready
      ? `Configure plugin settings first${readiness.missing?.length ? ` (missing: ${readiness.missing.join(", ")})` : ""}`
      : undefined;

  const baseLabel = "Sync from Notion";

  if (!readiness) {
    return { label: baseLabel, disabled: true, tooltip: "Loading settings..." };
  }
  if (!readiness.ready) {
    return { label: baseLabel, disabled: true, tooltip: settingsTooltip };
  }

  if (phase.kind === "error") {
    return { label: baseLabel, disabled: false, statusText: `Error: ${phase.message}`, isError: true };
  }

  if (phase.kind === "done") {
    const { created, skipped, failed, warning } = phase.summary;
    const view: ButtonView = {
      label: baseLabel,
      disabled: false,
      statusText: `Created ${created} · Skipped ${skipped} · Failed ${failed.length}`
    };
    const detailParts: string[] = [];
    if (failed.length > 0) detailParts.push(`First failed: ${failed[0].pageId}`);
    if (warning) detailParts.push(warning);
    if (detailParts.length > 0) view.detailText = detailParts.join(" — ");
    return view;
  }

  return { label: baseLabel, disabled: false };
}
