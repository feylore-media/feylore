import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Database } from "../../db/client.js";
import type { JobService } from "../jobs/service.js";
import type { NotificationService } from "../notifications/service.js";
import { outboundFetch } from "../metadata/outbound-fetch.js";
import { TaskOperations } from "../jobs/operations.js";
import { ConflictError } from "../../../shared/errors.js";
import {
  compareReleaseVersions,
  selectPublishedRelease,
  updateSettingsSchema,
  type UpdateObservation,
  type PublishedRelease,
} from "../../../shared/application-updates.js";
import { NOTIFICATION_TYPES } from "../../../shared/notifications.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import { AuditService } from "../audit/service.js";
import { requireCurrentGrant } from "../authorization/administration-safety.js";

export const UPDATE_TASK = "system.updates.check";
const settingsKey = "system.updates.settings.v1",
  stateKey = "system.updates.observation.v1";
export function installedApplication() {
  let version = "unknown";
  try {
    version = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
    ).version;
  } catch {
    /* Unknown is explicit for nonstandard source launches. */
  }
  return {
    version: process.env.FEYLORE_VERSION ?? version,
    channel: process.env.FEYLORE_CHANNEL ?? "development",
    commit: process.env.FEYLORE_COMMIT ?? "unknown",
    buildDate: process.env.FEYLORE_BUILD_DATE ?? "unknown",
    architecture: process.arch,
    installationType: process.env.FEYLORE_INSTALLATION_TYPE ?? "source",
  };
}
export class ApplicationUpdates {
  constructor(
    private db: Database,
    private jobs: JobService,
    private notifications: NotificationService,
  ) {}
  async settings() {
    const stored = (
      await this.db.$client.query(
        "SELECT value FROM system_settings WHERE key=$1",
        [settingsKey],
      )
    ).rows[0]?.value;
    const schedule = (
      await this.db.$client.query(
        "SELECT id,revision,enabled,cron,timezone,trigger_kind,interval_minutes FROM task_schedules WHERE preset_key='builtin:update-check'",
      )
    ).rows[0];
    const settings = updateSettingsSchema.parse(
      stored ?? {
        revision: 0,
        channel: "stable",
        notifications: false,
        scheduleEnabled: false,
        cron: "0 6 * * *",
        timezone: "UTC",
      },
    );
    const effective = {
      ...settings,
      ...(schedule
        ? {
            scheduleEnabled: schedule.enabled,
            cron: schedule.cron ?? settings.cron,
            scheduleTrigger: schedule.trigger_kind,
            intervalMinutes: schedule.interval_minutes ?? undefined,
            timezone: schedule.timezone,
          }
        : {}),
    };
    return {
      ...effective,
      token: createHash("sha256")
        .update(JSON.stringify({ settings: effective, schedule }))
        .digest("hex"),
    };
  }
  async observation() {
    const value = (
      await this.db.$client.query(
        "SELECT value FROM system_settings WHERE key=$1",
        [stateKey],
      )
    ).rows[0]?.value as UpdateObservation | undefined;
    return value
      ? {
          ...value,
          stale:
            value.stale || value.channel !== (await this.settings()).channel,
        }
      : null;
  }
  async save(raw: unknown, actor: string) {
    await requireCurrentGrant(
      this.db,
      actor,
      PERMISSIONS.SYSTEM_SETTINGS_WRITE,
    );
    await requireCurrentGrant(this.db, actor, PERMISSIONS.JOBS_ENQUEUE);
    const input = updateSettingsSchema.parse(raw),
      current = await this.settings();
    if (input.revision !== current.revision || input.token !== current.token)
      throw new ConflictError("Update settings changed; reload");
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949977)");
      const prior = (
        await client.query(
          "SELECT id,revision FROM task_schedules WHERE preset_key='builtin:update-check' FOR UPDATE",
        )
      ).rows[0];
      if ((await this.settings()).token !== input.token)
        throw new ConflictError("Update settings changed; reload");
      const { token: ignored, ...settings } = input;
      void ignored;
      await client.query(
        "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
        [settingsKey, { ...settings, revision: input.revision + 1 }],
      );
      const saved = await new TaskOperations(this.db, this.jobs).saveSchedule(
        {
          name: "Application update check",
          task: UPDATE_TASK,
          trigger: input.scheduleTrigger,
          ...(input.scheduleTrigger === "cron"
            ? { cron: input.cron }
            : { intervalMinutes: input.intervalMinutes }),
          timezone: input.timezone,
          enabled: input.scheduleEnabled,
          missed: "skip",
          payload: {},
          configuration: {},
          revision: prior?.revision ?? 0,
        },
        actor,
        prior?.id,
        client,
      );
      await client.query(
        "UPDATE task_schedules SET preset_key='builtin:update-check' WHERE id=$1",
        [saved.id],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await new AuditService(this.db).log(
      actor,
      "system.updates.settings",
      {
        channel: input.channel,
        enabled: input.scheduleEnabled,
        notifications: input.notifications,
      },
      undefined,
      "system",
      "updates",
    );
    return this.settings();
  }
  async check(signal: AbortSignal) {
    const client = await this.db.$client.connect();
    let locked = false;
    try {
      locked = (
        await client.query("SELECT pg_try_advisory_lock(1178949978) locked")
      ).rows[0].locked;
      if (!locked) return this.observation();
      const previous = await this.observation(),
        settings = await this.settings();
      if (previous && new Date(previous.retryAt).getTime() > Date.now())
        return previous;
      const at = new Date().toISOString();
      let latest: PublishedRelease | null = null,
        failure: string | null = null,
        truncated = false,
        retryAt = new Date(Date.now() + 300000).toISOString();
      try {
        for (let page = 1; page <= 3; page++) {
          const response = await outboundFetch(
            `https://api.github.com/repos/feylore-media/feylore/releases?per_page=30&page=${page}`,
            {
              signal,
              timeoutMs: 10000,
              maxBytes: 2 * 1024 ** 2,
              maxRedirects: 0,
              headers: {
                Accept: "application/vnd.github+json",
                "User-Agent": "Feylore-update-check",
              },
            },
          );
          if (response.status === 403 || response.status === 429) {
            failure = "rate_limited";
            const seconds = Number(response.headers.get("retry-after") ?? 3600);
            retryAt = new Date(
              Date.now() +
                Math.min(
                  86400,
                  Math.max(300, Number.isFinite(seconds) ? seconds : 3600),
                ) *
                  1000,
            ).toISOString();
            break;
          }
          if (response.status === 404) {
            failure = "repository_unavailable";
            break;
          }
          if (response.status !== 200) {
            failure = "upstream_unavailable";
            break;
          }
          const raw: unknown = JSON.parse(response.body),
            release = selectPublishedRelease(raw, settings.channel);
          if (
            release &&
            (!latest ||
              (compareReleaseVersions(release.version, latest.version) ?? 0) >
                0)
          )
            latest = release;
          if (!Array.isArray(raw) || raw.length < 30) break;
          truncated = page === 3;
        }
      } catch {
        failure = signal.aborted ? "cancelled" : "offline_or_invalid_response";
      }
      const installed = installedApplication(),
        comparison = latest
          ? compareReleaseVersions(latest.version, installed.version)
          : null;
      const observation: UpdateObservation = {
        channel: settings.channel,
        lastAttemptAt: at,
        lastSuccessAt: failure ? (previous?.lastSuccessAt ?? null) : at,
        failure,
        retryAt,
        latest: failure ? (previous?.latest ?? null) : latest,
        available: failure ? null : comparison === null ? null : comparison > 0,
        catalogTruncated: truncated,
        stale: Boolean(
          failure && previous && previous.channel !== settings.channel,
        ),
      };
      signal.throwIfAborted();
      await this.db.$client.query(
        "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
        [stateKey, observation],
      );
      const liveSettings = await this.settings();
      if (
        !failure &&
        observation.available &&
        latest &&
        liveSettings.notifications &&
        liveSettings.channel === settings.channel
      )
        await this.notifications.deliverDraft({
          recipient: {
            kind: "permission",
            permission: PERMISSIONS.SYSTEM_SETTINGS_READ,
          },
          type: NOTIFICATION_TYPES.SYSTEM_ANNOUNCEMENT,
          title: `Feylore ${latest.version} is available`,
          body: "Review the official release and deployment instructions before upgrading.",
          href: "/admin/system/update",
          subjectType: "system",
          subjectId: "application-update",
          dedupeKey: `application-update:${latest.id}:${settings.channel}`,
        });
      await new AuditService(this.db).log(
        null,
        "system.updates.checked",
        {
          channel: settings.channel,
          reason: failure ?? "checked",
          available: observation.available,
        },
        undefined,
        "system",
        "updates",
        failure ? "failure" : "success",
      );
      return observation;
    } finally {
      let unlockFailed = locked;
      try {
        if (locked) await client.query("SELECT pg_advisory_unlock(1178949978)");
        unlockFailed = false;
      } finally {
        client.release(unlockFailed);
      }
    }
  }
}
