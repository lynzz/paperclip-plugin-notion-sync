import { definePlugin, runWorker } from "@paperclipai/plugin-sdk";
import type { FetchLike, HttpResponseLike } from "./notion/client.js";
import { checkSettings, syncProject, type SyncDeps } from "./sync.js";

function adaptHostFetch(host: { fetch: (url: string, init?: RequestInit) => Promise<Response> }): FetchLike {
  return async (url, init) => {
    const response = await host.fetch(url, {
      method: init.method,
      headers: init.headers,
      body: init.body
    });
    const body = await response.text();
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    const adapted: HttpResponseLike = {
      status: response.status,
      statusText: response.statusText,
      headers,
      body
    };
    return adapted;
  };
}

const plugin = definePlugin({
  async setup(ctx) {
    ctx.data.register("settings-readiness", async () => {
      const cfg = await ctx.config.get();
      return checkSettings(cfg);
    });

    ctx.actions.register("sync-project", async (params) => {
      const projectId = params.projectId as string;
      const companyId = params.companyId as string;
      if (!projectId || !companyId) {
        throw new Error("sync-project requires projectId and companyId");
      }
      const deps: SyncDeps = {
        config: ctx.config,
        secrets: { resolve: (ref: string) => ctx.secrets.resolve(ref) },
        http: { fetch: adaptHostFetch(ctx.http) },
        issues: {
          list: (input) => ctx.issues.list(input as Parameters<typeof ctx.issues.list>[0]) as Promise<unknown[]>,
          create: (input) => ctx.issues.create(input as Parameters<typeof ctx.issues.create>[0])
        },
        logger: ctx.logger
      };
      return await syncProject(deps, { projectId, companyId });
    });
  },

  async onHealth() {
    return { status: "ok", message: "Plugin worker is running" };
  }
});

export default plugin;
runWorker(plugin, import.meta.url);
