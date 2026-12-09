import { z } from "zod";
export const OFFICIAL_RELEASES =
  "https://github.com/feylore-media/feylore/releases";
export const OFFICIAL_DEPLOYMENT =
  "https://github.com/feylore-media/feylore#installation";
export const updateSettingsSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    channel: z.enum(["stable", "prerelease"]),
    notifications: z.boolean(),
    scheduleEnabled: z.boolean(),
    scheduleTrigger: z.enum(["cron", "interval"]).default("cron"),
    intervalMinutes: z.number().int().min(1).max(525600).optional(),
    cron: z.string().max(100),
    timezone: z.string().max(100),
    token: z.string().length(64).optional(),
  })
  .strict();
export type UpdateSettings = z.infer<typeof updateSettingsSchema>;
export interface PublishedRelease {
  id: string;
  version: string;
  tag: string;
  url: string;
  notes: string;
  publishedAt: string;
  prerelease: boolean;
}
export interface UpdateObservation {
  channel: "stable" | "prerelease";
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  failure: string | null;
  retryAt: string;
  latest: PublishedRelease | null;
  available: boolean | null;
  catalogTruncated: boolean;
  stale?: boolean;
}

function semver(raw: string) {
  if (raw.length > 128) return null;
  const m =
    /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(
      raw,
    );
  if (!m) return null;
  const pre = m[4]?.split(".") ?? [];
  if (pre.some((p) => /^\d+$/.test(p) && p.length > 1 && p.startsWith("0")))
    return null;
  return { core: m.slice(1, 4).map(BigInt), pre };
}
export function compareReleaseVersions(a: string, b: string): number | null {
  const x = semver(a),
    y = semver(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++)
    if (x.core[i] !== y.core[i]) return x.core[i] > y.core[i] ? 1 : -1;
  if (!x.pre.length || !y.pre.length)
    return x.pre.length === y.pre.length ? 0 : !x.pre.length ? 1 : -1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i],
      q = y.pre[i];
    if (p === q) continue;
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p),
      qn = /^\d+$/.test(q);
    if (pn && qn) return BigInt(p) > BigInt(q) ? 1 : -1;
    if (pn !== qn) return pn ? -1 : 1;
    return p > q ? 1 : -1;
  }
  return 0;
}
export function selectPublishedRelease(
  raw: unknown,
  channel: UpdateSettings["channel"],
): PublishedRelease | null {
  const releases = z
    .array(
      z.object({
        id: z.union([z.number(), z.string()]),
        tag_name: z.string().max(128),
        draft: z.boolean(),
        prerelease: z.boolean(),
        html_url: z.string().max(500),
        body: z.string().nullable().optional(),
        published_at: z.iso.datetime().nullable(),
      }),
    )
    .max(30)
    .parse(raw);
  let best: PublishedRelease | null = null;
  for (const r of releases) {
    const parsed = semver(r.tag_name);
    if (
      r.draft ||
      !r.published_at ||
      !parsed ||
      (channel === "stable" && (r.prerelease || parsed.pre.length))
    )
      continue;
    const url = new URL(r.html_url);
    if (
      url.origin !== "https://github.com" ||
      url.pathname !==
        `/feylore-media/feylore/releases/tag/${encodeURIComponent(r.tag_name)}` ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    )
      continue;
    if (best && (compareReleaseVersions(r.tag_name, best.tag) ?? 0) <= 0)
      continue;
    best = {
      id: String(r.id),
      version: r.tag_name.replace(/^v/, ""),
      tag: r.tag_name,
      url: url.toString(),
      notes: (r.body ?? "").slice(0, 32000),
      publishedAt: r.published_at,
      prerelease: r.prerelease || !!parsed.pre.length,
    };
  }
  return best;
}
