import type { Database } from "../../db/client.js";
import type { CapabilityRegistry } from "./capability-registry.js";
import type { TaskRegistry } from "../jobs/registry.js";
import type { MetadataService } from "../metadata/service.js";
import { createHash } from "node:crypto";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import type {
  CapabilityImpact,
  PluginCapability,
} from "../../../shared/plugin-administration.js";
const key = "plugins.disabled-capabilities.v1";
/** Bundled lifecycle settings preserve media and immutable implementation evidence. */
export class PluginAdministration {
  constructor(
    private db: Database,
    private registry: CapabilityRegistry,
    private tasks: TaskRegistry,
    private metadata: MetadataService,
  ) {}
  async state() {
    return (
      (
        await this.db.$client.query(
          "SELECT value FROM system_settings WHERE key=$1",
          [key],
        )
      ).rows[0]?.value ?? { revision: 0, ids: [] }
    );
  }
  async inventory(): Promise<PluginCapability[]> {
    await this.registry.refreshAvailability();
    const disabled = (await this.state()).ids as string[];
    const providers = await this.metadata.listProvidersWithDescriptors();
    return this.registry.list().map((c) => ({
      ...c,
      configuration: {},
      configurationSchema: undefined,
      enabled:
        !disabled.includes(c.id) &&
        (c.stage !== "metadata" ||
          providers.find((p) => p.key === c.pluginId)?.enabled === true),
      state:
        c.stage === "metadata" &&
        providers.find((p) => p.key === c.pluginId)?.implemented === false
          ? "unsupported"
          : disabled.includes(c.id) ||
              (c.stage === "metadata" &&
                providers.find((p) => p.key === c.pluginId)?.enabled !== true)
            ? "bundled_disabled"
            : c.stage === "metadata" &&
                ["configuration_required", "connection_error"].includes(
                  providers.find((p) => p.key === c.pluginId)
                    ?.availabilityStatus ?? "",
                )
              ? "unavailable"
              : c.available
                ? "bundled_available"
                : /optional|not installed/i.test(c.unavailableReason ?? "")
                  ? "runtime_required"
                  : "unavailable",
      configurationStatus:
        c.stage === "metadata"
          ? (providers.find((p) => p.key === c.pluginId)?.availabilityStatus ??
            "unavailable")
          : null,
      configurable:
        c.stage === "extraction" ||
        (c.stage === "conversion" && c.operation === "publication-convert") ||
        c.stage === "enhancement",
      settingsPath:
        c.stage === "metadata"
          ? "/admin/metadata/providers"
          : `/admin/ingestion/stages/${c.stage}`,
      tasks: this.tasks
        .list()
        .filter((d) => d.capability === c.id)
        .map((d) => d.key),
    }));
  }
  async impact(id: string): Promise<CapabilityImpact> {
    const capabilities = await this.inventory(),
      capability = capabilities.find((c) => c.id === id);
    if (!capability) throw new NotFoundError("Capability not registered");
    const reference = JSON.stringify(id);
    const settings = (
      await this.db.$client.query(
        "SELECT key,value FROM system_settings WHERE key IN ('ingestion.profiles.v1','processing.policies')",
      )
    ).rows;
    const profiles = (
      settings.find((r) => r.key === "ingestion.profiles.v1")?.value
        ?.profiles ?? []
    )
      .filter((p: unknown) => JSON.stringify(p).includes(reference))
      .map((p: { id: string; name: string }) => ({ id: p.id, name: p.name }));
    const moduleSettings = Object.entries(
      settings.find((r) => r.key === "processing.policies")?.value?.policies ??
        {},
    )
      .filter(([, v]) => JSON.stringify(v).includes(reference))
      .map(([k]) => k);
    const counts = (
      await this.db.$client.query(
        `SELECT count(*) FILTER(WHERE j.status='queued')::int pending,count(*) FILTER(WHERE j.status='running')::int active FROM job_runs j LEFT JOIN ingest_items i ON i.id=j.correlation_id WHERE j.status IN ('queued','running') AND (j.type=ANY($1) OR position($2 in coalesce(i.policy_snapshot::text,''))>0)`,
        [capability.tasks, reference],
      )
    ).rows[0];
    const schedules = (
      await this.db.$client.query(
        "SELECT count(*)::int count FROM task_schedules WHERE task=ANY($1)",
        [capability.tasks],
      )
    ).rows[0].count;
    const result = {
      profiles,
      moduleSettings,
      schedules,
      ...counts,
      dependencies: capabilities
        .filter((c) => c.dependencies.includes(id))
        .map((c) => c.id),
      activePolicy: "drain_at_safe_boundaries" as const,
    };
    return {
      ...result,
      token: createHash("sha256")
        .update(JSON.stringify({ result, state: await this.state() }))
        .digest("hex"),
    };
  }

  async setEnabled(id: string, enabled: boolean, token: string) {
    const capability = (await this.inventory()).find((c) => c.id === id);
    if (!capability) throw new NotFoundError("Capability not registered");
    if (!capability.configurable)
      throw new ValidationError("Mandatory core gates cannot be disabled");
    const current = await this.state(),
      preview = await this.impact(id);
    if (preview.token !== token)
      throw new ConflictError("Capability impact changed; preview again");
    if (
      !enabled &&
      (await this.inventory()).some(
        (c) => c.enabled && c.dependencies.includes(id),
      )
    )
      throw new ValidationError(
        "Dependent capabilities must be disabled first",
      );
    const ids = new Set<string>(current.ids);
    if (enabled) ids.delete(id);
    else ids.add(id);
    const saved = await this.db.$client.query(
      `INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now() WHERE (system_settings.value->>'revision')::int=$3 RETURNING key`,
      [
        key,
        { revision: current.revision + 1, ids: [...ids] },
        current.revision,
      ],
    );
    if (!saved.rowCount)
      throw new ConflictError("Capability settings changed; preview again");
    await this.registry.refreshAvailability();

    return this.inventory();
  }
}
