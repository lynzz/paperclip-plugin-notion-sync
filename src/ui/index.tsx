import { useState } from "react";
import {
  usePluginAction,
  usePluginData,
  useHostContext,
  type PluginHostContext
} from "@paperclipai/plugin-sdk/ui";

interface SyncToolbarButtonProps {
  context: PluginHostContext & { entityId: string; entityType: "project" };
}
import type { SyncSummary } from "../sync.js";
import { computeButtonView, type ButtonPhase, type ReadinessState } from "./state.js";

export function SyncToolbarButton(_props: SyncToolbarButtonProps) {
  const ctx = useHostContext();
  const { data: readiness } = usePluginData<ReadinessState>("settings-readiness");
  const sync = usePluginAction("sync-project");
  const [phase, setPhase] = useState<ButtonPhase>({ kind: "idle" });

  const view = computeButtonView(readiness ?? undefined, phase);

  async function handleClick() {
    if (view.disabled) return;
    setPhase({ kind: "running" });
    try {
      const summary = (await sync({
        projectId: ctx.entityId ?? "",
        companyId: ctx.companyId ?? ""
      })) as SyncSummary;
      setPhase({ kind: "done", summary });
    } catch (err) {
      setPhase({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={view.disabled}
        title={view.tooltip}
      >
        {view.label}
      </button>
      {view.statusText ? (
        <span
          style={{
            fontSize: "0.85em",
            color: view.isError ? "var(--destructive, #b91c1c)" : "var(--muted-foreground, #64748b)"
          }}
        >
          {view.statusText}
          {view.detailText ? <span style={{ marginLeft: "0.5em" }}>· {view.detailText}</span> : null}
        </span>
      ) : null}
    </span>
  );
}
