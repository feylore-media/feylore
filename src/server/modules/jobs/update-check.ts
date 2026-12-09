import { z } from "zod";
import type { TaskRegistry } from "./registry.js";
import type { AppContext } from "../../context.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
export function registerUpdateTask(registry: TaskRegistry) {
  registry.register({
    key: "system.updates.check",
    owner: "system",
    implementation: {
      id: "feylore.updates",
      version: "1.0.0",
      contractVersion: 1,
    },
    version: 1,
    queue: "system.updates.check",
    input: z.object({}).strict(),
    manualPermission: PERMISSIONS.SYSTEM_SETTINGS_WRITE,
    triggers: ["manual", "event", "cron", "interval"],
    unattended: true,
    overlapScope: "instance",
    resource: "maintenance",
    concurrency: 2,
    priority: "maintenance",
    cancellation: "cooperative",
    maxAttempts: 1,
  });
}
export async function registerUpdateHandler(ctx: AppContext) {
  await ctx.jobs.execution.register(
    "system.updates.check",
    async (_payload, signal) => {
      const result = await ctx.updates.check(signal);
      if (result?.failure) throw new Error(`update_check_${result.failure}`);
    },
  );
}
