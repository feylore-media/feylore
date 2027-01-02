import fs from "node:fs/promises";
import path from "node:path";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "../../../../shared/errors.js";
import type {
  LiveTvAuthType,
  LiveTvGuideChannelEntry,
  LiveTvGuideResponse,
  LiveTvMediaKind,
  LiveTvSourceTestResult,
  LiveTvStreamFormat,
  LiveTvVisibility,
} from "../../../../shared/live-tv-channels.js";
import type { PlaybackManifest } from "../../../../shared/playback.js";
import type {
  LiveTvChannelPublic,
  LiveTvPlaylistPublic,
  LiveTvProgramPublic,
  LiveTvSourceKind,
} from "../../../../shared/tv.js";
import { isIP } from "node:net";
import type { Database } from "../../../db/client.js";
import * as schema from "../../../db/schema.js";
import { generateId } from "../../../security/crypto.js";
import { isPrivateIp } from "../../../security/ssrf.js";
import { outboundFetch } from "../../metadata/outbound-fetch.js";
import { classifyLiveStream, parseM3uDocument } from "./m3u-parser.js";
import {
  LiveMpegTsRemuxManager,
  MAX_HLS_MANIFEST_BYTES,
  buildIptvAuthHeaders,
  decryptIptvAuth,
  encryptIptvAuth,
  fetchValidatedRasterLogo,
  looksLikeHlsManifest,
  openValidatedLiveResource,
  readBoundedResponseBytes,
  redactIptvText,
  rewriteHlsManifest,
  signHlsResourceToken,
  verifyHlsResourceToken,
} from "./stream-security.js";
import { parseGuideDocument, type ParsedXmltvProgram } from "./xmltv.js";

const M3U_MAX_BYTES = 5 * 1024 * 1024;
const XMLTV_MAX_BYTES = 10 * 1024 * 1024;
const LOGO_CACHE_MAX_ENTRIES = 150;
const LOGO_CACHE_TTL_MS = 30 * 60 * 1000;

export interface LiveTvViewerScope {
  userId: string;
  canManageInstance?: boolean;
}

function publicProgram(
  row: typeof schema.liveTvPrograms.$inferSelect,
): LiveTvProgramPublic {
  return {
    id: row.id,
    channelId: row.channelId,
    title: row.title,
    description: row.description,
    category: row.category ?? null,
    episodeNum: row.episodeNum ?? null,
    iconUrl: row.iconUrl ?? null,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
  };
}

function assertStaticSafeHttpUrl(urlString: string) {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new ValidationError("Invalid source URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ValidationError("Only HTTP/HTTPS source URLs are supported");
  }
  const rawHost = parsed.hostname.toLowerCase();
  const host =
    rawHost.startsWith("[") && rawHost.endsWith("]")
      ? rawHost.slice(1, -1)
      : rawHost;
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    (isIP(host) && isPrivateIp(host))
  ) {
    throw new ValidationError("Blocked unsafe remote media URL");
  }
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const secs = Number.parseInt(headerVal.trim(), 10);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.min(secs * 1000, 24 * 60 * 60 * 1000);
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs) && dateMs > Date.now()) {
    return Math.min(dateMs - Date.now(), 24 * 60 * 60 * 1000);
  }
  return null;
}

function resolveCatchupStreamUrl(
  channel: typeof schema.liveTvChannels.$inferSelect,
  program: typeof schema.liveTvPrograms.$inferSelect,
): string | null {
  const mode = (channel.catchupMode ?? "").toLowerCase();
  if (!mode && !channel.catchupSource) return null;
  if (channel.catchupDays && channel.catchupDays > 0) {
    const oldestAllowed =
      Date.now() - channel.catchupDays * 24 * 60 * 60 * 1000;
    if (program.startsAt.getTime() < oldestAllowed) return null;
  }
  if (program.endsAt.getTime() > Date.now()) return null;

  const startSec = Math.floor(program.startsAt.getTime() / 1000);
  const endSec = Math.floor(program.endsAt.getTime() / 1000);
  const durationSec = Math.max(60, endSec - startSec);
  const pad = (n: number) => String(n).padStart(2, "0");
  const d = program.startsAt;

  const expandTemplate = (tpl: string) =>
    tpl
      .replace(/\{utc\}|\$\{start\}/gi, String(startSec))
      .replace(
        /\{lutc\}|\$\{timestamp\}/gi,
        String(Math.floor(Date.now() / 1000)),
      )
      .replace(/\{utcend\}|\$\{end\}/gi, String(endSec))
      .replace(/\{duration\}|\$\{duration\}/gi, String(durationSec))
      .replace(/\{Y\}/g, String(d.getUTCFullYear()))
      .replace(/\{m\}/g, pad(d.getUTCMonth() + 1))
      .replace(/\{d\}/g, pad(d.getUTCDate()))
      .replace(/\{H\}/g, pad(d.getUTCHours()))
      .replace(/\{M\}/g, pad(d.getUTCMinutes()))
      .replace(/\{S\}/g, pad(d.getUTCSeconds()));

  let candidate: string;
  if (channel.catchupSource) {
    const expanded = expandTemplate(channel.catchupSource);
    if (/^https?:\/\//i.test(expanded)) {
      candidate = expanded;
    } else {
      candidate = `${channel.streamUrl}${expanded}`;
    }
  } else if (mode === "shift" || mode === "timeshift") {
    const sep = channel.streamUrl.includes("?") ? "&" : "?";
    candidate = `${channel.streamUrl}${sep}utc=${startSec}&lutc=${Math.floor(Date.now() / 1000)}`;
  } else if (mode === "append") {
    const sep = channel.streamUrl.includes("?") ? "&" : "?";
    candidate = `${channel.streamUrl}${sep}catchup_start=${startSec}&catchup_end=${endSec}`;
  } else if (mode === "default" && channel.streamUrl.includes("{")) {
    candidate = expandTemplate(channel.streamUrl);
  } else {
    const sep = channel.streamUrl.includes("?") ? "&" : "?";
    candidate = `${channel.streamUrl}${sep}utc=${startSec}&duration=${durationSec}`;
  }

  try {
    const baseOrigin = new URL(channel.streamUrl).origin;
    const resolved = new URL(candidate, channel.streamUrl);
    // Keep catch-up template strictly bound to the channel's origin unless explicitly HTTPS
    if (
      resolved.origin !== baseOrigin &&
      resolved.protocol !== "https:" &&
      resolved.protocol !== "http:"
    ) {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

export class LiveTvService {
  readonly remuxManager = new LiveMpegTsRemuxManager();
  private readonly logoCache = new Map<
    string,
    { buffer: Buffer; contentType: string; expiresAt: number }
  >();
  private readonly activeDirectConnections = new Map<string, number>();

  constructor(
    private readonly db: Database,
    private readonly encryptionSecret: string = "feylore-livetv-default-secret",
  ) {}

  async close(): Promise<void> {
    this.logoCache.clear();
    await this.remuxManager.closeAll();
  }

  private playlistVisibilityClause(viewerUserId?: string) {
    if (!viewerUserId) {
      return isNull(schema.liveTvPlaylists.ownerUserId);
    }
    return or(
      isNull(schema.liveTvPlaylists.ownerUserId),
      eq(schema.liveTvPlaylists.ownerUserId, viewerUserId),
    );
  }

  private async requirePlaylistRow(
    id: string,
    viewerUserId?: string,
  ): Promise<typeof schema.liveTvPlaylists.$inferSelect> {
    const playlist = await this.db.query.liveTvPlaylists.findFirst({
      where: eq(schema.liveTvPlaylists.id, id),
    });
    if (!playlist) {
      throw new NotFoundError("Live TV playlist not found");
    }
    if (
      playlist.ownerUserId !== null &&
      playlist.ownerUserId !== viewerUserId
    ) {
      // Do not reveal existence of another user's private IPTV source
      throw new NotFoundError("Live TV playlist not found");
    }
    return playlist;
  }

  private async requirePlaylistWriteRow(
    id: string,
    actor?: LiveTvViewerScope,
  ): Promise<typeof schema.liveTvPlaylists.$inferSelect> {
    const playlist = await this.requirePlaylistRow(id, actor?.userId);
    if (playlist.ownerUserId === null) {
      if (actor && actor.canManageInstance === false) {
        throw new ForbiddenError(
          "Managing instance-wide Live TV sources requires TV write permission",
        );
      }
    } else if (!actor || playlist.ownerUserId !== actor.userId) {
      throw new NotFoundError("Live TV playlist not found");
    }
    return playlist;
  }

  private async requireChannelWithPlaylist(
    channelId: string,
    viewerUserId?: string,
  ): Promise<{
    channel: typeof schema.liveTvChannels.$inferSelect;
    playlist: typeof schema.liveTvPlaylists.$inferSelect;
  }> {
    const channel = await this.db.query.liveTvChannels.findFirst({
      where: eq(schema.liveTvChannels.id, channelId),
    });
    if (!channel) throw new NotFoundError("Live TV channel not found");
    const playlist = await this.requirePlaylistRow(
      channel.playlistId,
      viewerUserId,
    );
    return { channel, playlist };
  }

  async canUserAccessChannel(
    userId: string,
    channelId: string,
    hasTvReadPermission = true,
  ): Promise<boolean> {
    if (!hasTvReadPermission) return false;
    const channel = await this.db.query.liveTvChannels.findFirst({
      where: eq(schema.liveTvChannels.id, channelId),
    });
    if (!channel || !channel.enabled) return false;
    const playlist = await this.db.query.liveTvPlaylists.findFirst({
      where: eq(schema.liveTvPlaylists.id, channel.playlistId),
    });
    if (!playlist) return false;
    if (playlist.ownerUserId !== null && playlist.ownerUserId !== userId) {
      return false;
    }
    return true;
  }

  async listPlaylists(
    viewer?: LiveTvViewerScope,
  ): Promise<LiveTvPlaylistPublic[]> {
    const rows = await this.db
      .select({
        playlist: schema.liveTvPlaylists,
        channelCount: count(schema.liveTvChannels.id),
      })
      .from(schema.liveTvPlaylists)
      .leftJoin(
        schema.liveTvChannels,
        eq(schema.liveTvChannels.playlistId, schema.liveTvPlaylists.id),
      )
      .where(this.playlistVisibilityClause(viewer?.userId))
      .groupBy(schema.liveTvPlaylists.id)
      .orderBy(asc(schema.liveTvPlaylists.name));

    return rows.map((row) =>
      this.toPlaylistPublic(row.playlist, row.channelCount),
    );
  }

  async createPlaylist(
    input: {
      name: string;
      sourceKind: LiveTvSourceKind;
      visibility?: LiveTvVisibility;
      sourceUrl?: string;
      epgUrl?: string;
      authType?: LiveTvAuthType;
      authUsername?: string;
      authSecret?: string;
      authHeaderName?: string;
      maxConnections?: number;
      refreshIntervalMinutes?: number;
      sourceConfig?: Record<string, unknown>;
    },
    actor?: LiveTvViewerScope,
  ): Promise<string> {
    const visibility: LiveTvVisibility = input.visibility ?? "instance";
    if (
      visibility === "instance" &&
      actor &&
      actor.canManageInstance === false
    ) {
      throw new ForbiddenError(
        "Creating instance-wide Live TV sources requires TV write permission",
      );
    }
    if (visibility === "personal" && !actor?.userId) {
      throw new ValidationError("Personal IPTV sources require an owner user");
    }

    if (input.sourceUrl) {
      assertStaticSafeHttpUrl(input.sourceUrl);
    }
    if (input.epgUrl) {
      assertStaticSafeHttpUrl(input.epgUrl);
    }

    const authType: LiveTvAuthType = input.authType ?? "none";
    const credentialsEncrypted = encryptIptvAuth(this.encryptionSecret, {
      authType,
      username: input.authUsername,
      secret: input.authSecret,
      headerName: input.authHeaderName,
    });
    const refreshIntervalMinutes = input.refreshIntervalMinutes ?? 360;
    const id = generateId();

    await this.db.insert(schema.liveTvPlaylists).values({
      id,
      ownerUserId: visibility === "personal" ? actor!.userId : null,
      visibility,
      name: input.name,
      sourceKind: input.sourceKind,
      sourceUrl: input.sourceUrl,
      epgUrl: input.epgUrl,
      authType,
      credentialsEncrypted,
      maxConnections: input.maxConnections ?? 2,
      refreshIntervalMinutes,
      sourceConfig: input.sourceConfig,
      nextFetchAt:
        input.sourceKind === "m3u" && input.sourceUrl ? new Date() : null,
    });
    return id;
  }

  async getPlaylist(
    id: string,
    viewerUserId?: string,
  ): Promise<LiveTvPlaylistPublic> {
    const playlist = await this.requirePlaylistRow(id, viewerUserId);

    const [{ value: channelCount }] = await this.db
      .select({ value: count(schema.liveTvChannels.id) })
      .from(schema.liveTvChannels)
      .where(eq(schema.liveTvChannels.playlistId, id));

    return this.toPlaylistPublic(playlist, channelCount);
  }

  async updatePlaylist(
    id: string,
    input: Partial<{
      name: string;
      sourceKind: LiveTvSourceKind;
      visibility: LiveTvVisibility;
      sourceUrl: string;
      epgUrl: string;
      authType: LiveTvAuthType;
      authUsername: string;
      authSecret: string;
      authHeaderName: string;
      maxConnections: number;
      refreshIntervalMinutes: number;
      sourceConfig: Record<string, unknown>;
    }>,
    actor?: LiveTvViewerScope,
  ) {
    const existing = await this.requirePlaylistWriteRow(id, actor);
    const updates: Record<string, unknown> = {
      updatedAt: new Date(),
    };
    if (input.name !== undefined) updates.name = input.name;
    if (input.sourceKind !== undefined) updates.sourceKind = input.sourceKind;
    if (input.sourceUrl !== undefined) {
      await assertStaticSafeHttpUrl(input.sourceUrl);
      updates.sourceUrl = input.sourceUrl;
      updates.etag = null;
      updates.lastModified = null;
    }
    if (input.epgUrl !== undefined) {
      if (input.epgUrl) await assertStaticSafeHttpUrl(input.epgUrl);
      updates.epgUrl = input.epgUrl;
      updates.epgEtag = null;
      updates.epgLastModified = null;
    }
    if (input.maxConnections !== undefined) {
      updates.maxConnections = input.maxConnections;
    }
    if (input.refreshIntervalMinutes !== undefined) {
      updates.refreshIntervalMinutes = input.refreshIntervalMinutes;
    }
    if (input.sourceConfig !== undefined) {
      updates.sourceConfig = input.sourceConfig;
    }
    if (
      input.authType !== undefined ||
      input.authSecret !== undefined ||
      input.authUsername !== undefined ||
      input.authHeaderName !== undefined
    ) {
      const prevAuth = decryptIptvAuth(
        this.encryptionSecret,
        existing.credentialsEncrypted,
      );
      const nextAuthType =
        input.authType ?? (existing.authType as LiveTvAuthType);
      updates.authType = nextAuthType;
      updates.credentialsEncrypted =
        nextAuthType === "none"
          ? null
          : encryptIptvAuth(this.encryptionSecret, {
              authType: nextAuthType,
              username: input.authUsername ?? prevAuth.username,
              secret: input.authSecret ?? prevAuth.secret,
              headerName: input.authHeaderName ?? prevAuth.headerName,
            });
    }

    await this.db
      .update(schema.liveTvPlaylists)
      .set(updates)
      .where(eq(schema.liveTvPlaylists.id, id));
  }

  async deletePlaylist(id: string, actor?: LiveTvViewerScope) {
    await this.requirePlaylistWriteRow(id, actor);
    await this.db
      .delete(schema.liveTvPlaylists)
      .where(eq(schema.liveTvPlaylists.id, id));
  }

  async testSource(input: {
    sourceUrl: string;
    epgUrl?: string;
    authType?: LiveTvAuthType;
    authUsername?: string;
    authSecret?: string;
    authHeaderName?: string;
  }): Promise<LiveTvSourceTestResult> {
    const authHeaders = buildIptvAuthHeaders({
      authType: input.authType ?? "none",
      username: input.authUsername,
      secret: input.authSecret,
      headerName: input.authHeaderName,
    });

    let m3uBodyText: string;
    if (input.sourceUrl.toLowerCase().startsWith("https://")) {
      const m3uOut = await outboundFetch(input.sourceUrl, {
        maxBytes: M3U_MAX_BYTES,
        maxRedirects: 5,
        headers: authHeaders,
        timeoutMs: 12_000,
      });
      if (m3uOut.status < 200 || m3uOut.status >= 300) {
        throw new ValidationError(
          `Playlist test failed with HTTP ${m3uOut.status}`,
        );
      }
      m3uBodyText = m3uOut.body;
    } else {
      const { response } = await openValidatedLiveResource(input.sourceUrl, {
        allowHttp: true,
        headers: authHeaders,
        customAuthHeaderName: input.authHeaderName,
        timeoutMs: 12_000,
      });
      if (response.status < 200 || response.status >= 300) {
        await response.body?.cancel().catch(() => undefined);
        throw new ValidationError(
          `Playlist test failed with HTTP ${response.status}`,
        );
      }
      m3uBodyText = (
        await readBoundedResponseBytes(response, M3U_MAX_BYTES)
      ).toString("utf8");
    }
    const parsed = parseM3uDocument(m3uBodyText);
    if (parsed.entries.length === 0) {
      throw new ValidationError(
        "Playlist is valid HTTP but contains 0 playable channels",
      );
    }

    let videoCount = 0;
    let radioCount = 0;
    const groupSet = new Set<string>();
    const tvgIds = new Set<string>();
    for (const entry of parsed.entries) {
      if (entry.mediaKind === "audio") radioCount++;
      else videoCount++;
      if (entry.groupTitle) groupSet.add(entry.groupTitle);
      if (entry.tvgId) tvgIds.add(entry.tvgId.toLowerCase());
    }

    let epgProgramCount = 0;
    let matchedEpgChannels = 0;
    const effectiveEpgUrl = input.epgUrl ?? parsed.headerEpgUrl;
    if (effectiveEpgUrl) {
      let xmlText: string | null = null;
      if (effectiveEpgUrl.toLowerCase().startsWith("https://")) {
        const epgOut = await outboundFetch(effectiveEpgUrl, {
          maxBytes: XMLTV_MAX_BYTES,
          maxRedirects: 5,
          headers: authHeaders,
          timeoutMs: 12_000,
        });
        if (epgOut.status >= 200 && epgOut.status < 300) {
          xmlText = epgOut.body;
        }
      } else {
        const epgRes = await openValidatedLiveResource(effectiveEpgUrl, {
          allowHttp: true,
          headers: authHeaders,
          customAuthHeaderName: input.authHeaderName,
          timeoutMs: 12_000,
        });
        if (epgRes.response.status >= 200 && epgRes.response.status < 300) {
          xmlText = (
            await readBoundedResponseBytes(epgRes.response, XMLTV_MAX_BYTES)
          ).toString("utf8");
        } else {
          await epgRes.response.body?.cancel().catch(() => undefined);
        }
      }
      if (xmlText !== null) {
        const guideDoc = parseGuideDocument(xmlText);
        epgProgramCount = guideDoc.programs.length;
        const matchedIds = new Set<string>();
        for (const p of guideDoc.programs) {
          const lower = p.tvgId.toLowerCase();
          if (tvgIds.has(lower)) matchedIds.add(lower);
        }
        matchedEpgChannels = matchedIds.size;
      }
    }

    return {
      ok: true,
      channelCount: parsed.entries.length,
      videoCount,
      radioCount,
      groups: Array.from(groupSet).sort((a, b) => a.localeCompare(b)),
      autoDiscoveredEpgUrl: parsed.headerEpgUrl,
      epgProgramCount,
      matchedEpgChannels,
    };
  }

  async listChannels(
    playlistId: string,
    viewerUserId?: string,
  ): Promise<LiveTvChannelPublic[]> {
    await this.requirePlaylistRow(playlistId, viewerUserId);
    const rows = await this.db
      .select()
      .from(schema.liveTvChannels)
      .where(eq(schema.liveTvChannels.playlistId, playlistId))
      .orderBy(
        asc(schema.liveTvChannels.sortOrder),
        asc(schema.liveTvChannels.name),
      );

    const current = await this.currentPrograms(playlistId);
    return rows.map((row) => ({
      ...this.toChannelPublic(row),
      currentProgram: current.get(row.id) ?? null,
    }));
  }

  async createChannel(
    playlistId: string,
    input: {
      name: string;
      channelNumber?: number | null;
      groupTitle?: string;
      logoUrl?: string;
      streamUrl: string;
      mediaKind?: LiveTvMediaKind;
      tvgId?: string;
      sortOrder?: number;
      enabled?: boolean;
    },
    actor?: LiveTvViewerScope,
  ): Promise<string> {
    await this.requirePlaylistWriteRow(playlistId, actor);
    const classified = classifyLiveStream({
      streamUrl: input.streamUrl,
      radioAttr: input.mediaKind === "audio" ? "true" : undefined,
      groupTitle: input.groupTitle,
    });
    const id = generateId();
    await this.db.insert(schema.liveTvChannels).values({
      id,
      playlistId,
      name: input.name,
      channelNumber: input.channelNumber ?? null,
      groupTitle: input.groupTitle,
      logoUrl: input.logoUrl,
      streamUrl: input.streamUrl,
      mediaKind: input.mediaKind ?? classified.mediaKind,
      streamFormat: classified.streamFormat,
      tvgId: input.tvgId,
      sortOrder: input.sortOrder ?? 0,
      enabled: input.enabled ?? true,
    });
    return id;
  }

  async getChannel(
    id: string,
    viewerUserId?: string,
  ): Promise<LiveTvChannelPublic> {
    const { channel } = await this.requireChannelWithPlaylist(id, viewerUserId);
    const now = new Date();
    const current = await this.currentPrograms(channel.playlistId, id, now);
    const programs = schema.liveTvPrograms;
    const upcoming = await this.db
      .select()
      .from(programs)
      .where(and(eq(programs.channelId, id), gt(programs.startsAt, now)))
      .orderBy(asc(programs.startsAt))
      .limit(12);
    return {
      ...this.toChannelPublic(channel),
      currentProgram: current.get(id) ?? null,
      upcomingPrograms: upcoming.map(publicProgram),
    };
  }

  private async currentPrograms(
    playlistId: string,
    channelId?: string,
    now = new Date(),
  ) {
    const programs = schema.liveTvPrograms;
    const channels = schema.liveTvChannels;
    const rows = await this.db
      .selectDistinctOn([programs.channelId], { program: programs })
      .from(programs)
      .innerJoin(channels, eq(channels.id, programs.channelId))
      .where(
        and(
          eq(channels.playlistId, playlistId),
          channelId ? eq(channels.id, channelId) : undefined,
          lte(programs.startsAt, now),
          gt(programs.endsAt, now),
        ),
      )
      .orderBy(programs.channelId, desc(programs.startsAt), programs.id);
    return new Map(
      rows.map(({ program }) => [program.channelId, publicProgram(program)]),
    );
  }

  async updateChannel(
    id: string,
    input: Partial<{
      name: string;
      channelNumber: number | null;
      groupTitle: string;
      logoUrl: string;
      streamUrl: string;
      mediaKind: LiveTvMediaKind;
      tvgId: string;
      sortOrder: number;
      enabled: boolean;
    }>,
    actor?: LiveTvViewerScope,
  ) {
    const { channel } = await this.requireChannelWithPlaylist(
      id,
      actor?.userId,
    );
    await this.requirePlaylistWriteRow(channel.playlistId, actor);
    const extra: Record<string, unknown> = {};
    if (input.streamUrl) {
      const classified = classifyLiveStream({
        streamUrl: input.streamUrl,
        radioAttr:
          (input.mediaKind ?? channel.mediaKind) === "audio"
            ? "true"
            : undefined,
        groupTitle: input.groupTitle ?? channel.groupTitle ?? undefined,
      });
      extra.streamFormat = classified.streamFormat;
    }
    await this.db.transaction(async (tx) => {
      await tx
        .select({ id: schema.liveTvPlaylists.id })
        .from(schema.liveTvPlaylists)
        .where(eq(schema.liveTvPlaylists.id, channel.playlistId))
        .for("update");
      const [changed] = await tx
        .update(schema.liveTvChannels)
        .set({ ...input, ...extra, updatedAt: new Date() })
        .where(eq(schema.liveTvChannels.id, id))
        .returning({ id: schema.liveTvChannels.id });
      if (!changed) throw new NotFoundError("Live TV channel not found");
    });
  }

  async deleteChannel(id: string, actor?: LiveTvViewerScope) {
    const { channel } = await this.requireChannelWithPlaylist(
      id,
      actor?.userId,
    );
    await this.requirePlaylistWriteRow(channel.playlistId, actor);
    await this.db.transaction(async (tx) => {
      await tx
        .select({ id: schema.liveTvPlaylists.id })
        .from(schema.liveTvPlaylists)
        .where(eq(schema.liveTvPlaylists.id, channel.playlistId))
        .for("update");
      const [removed] = await tx
        .delete(schema.liveTvChannels)
        .where(eq(schema.liveTvChannels.id, id))
        .returning({ id: schema.liveTvChannels.id });
      if (!removed) throw new NotFoundError("Live TV channel not found");
    });
  }

  async getGuideWindow(
    viewerUserId: string,
    query: {
      start?: string;
      end?: string;
      playlistId?: string;
      group?: string;
      mediaKind?: "all" | "video" | "audio";
      favoritesOnly?: boolean;
      q?: string;
      limit?: number;
    },
    favoriteChannelIds: Set<string>,
  ): Promise<LiveTvGuideResponse> {
    const now = new Date();
    const defaultStart = new Date(
      Math.floor(now.getTime() / (30 * 60 * 1000)) * (30 * 60 * 1000),
    );
    const windowStart = query.start ? new Date(query.start) : defaultStart;
    const windowEnd = query.end
      ? new Date(query.end)
      : new Date(windowStart.getTime() + 4 * 60 * 60 * 1000);

    const conditions = [
      this.playlistVisibilityClause(viewerUserId),
      eq(schema.liveTvChannels.enabled, true),
    ];
    if (query.playlistId) {
      conditions.push(eq(schema.liveTvChannels.playlistId, query.playlistId));
    }
    if (query.mediaKind === "video" || query.mediaKind === "audio") {
      conditions.push(eq(schema.liveTvChannels.mediaKind, query.mediaKind));
    }
    if (query.group) {
      conditions.push(eq(schema.liveTvChannels.groupTitle, query.group));
    }
    if (query.q) {
      conditions.push(ilike(schema.liveTvChannels.name, `%${query.q}%`));
    }
    if (query.favoritesOnly) {
      if (favoriteChannelIds.size === 0) {
        return {
          windowStart: windowStart.toISOString(),
          windowEnd: windowEnd.toISOString(),
          serverNow: now.toISOString(),
          groups: [],
          channels: [],
        };
      }
      conditions.push(
        inArray(schema.liveTvChannels.id, Array.from(favoriteChannelIds)),
      );
    }

    // Distinct groups across all authorized enabled channels (for group pills)
    const groupRows = await this.db
      .selectDistinct({ groupTitle: schema.liveTvChannels.groupTitle })
      .from(schema.liveTvChannels)
      .innerJoin(
        schema.liveTvPlaylists,
        eq(schema.liveTvPlaylists.id, schema.liveTvChannels.playlistId),
      )
      .where(
        and(
          this.playlistVisibilityClause(viewerUserId),
          eq(schema.liveTvChannels.enabled, true),
          query.mediaKind === "video" || query.mediaKind === "audio"
            ? eq(schema.liveTvChannels.mediaKind, query.mediaKind)
            : undefined,
        ),
      );

    const groups = groupRows
      .map((r) => r.groupTitle)
      .filter((g): g is string => Boolean(g && g.trim()))
      .sort((a, b) => a.localeCompare(b));

    const channelRows = await this.db
      .select({
        channel: schema.liveTvChannels,
        playlistName: schema.liveTvPlaylists.name,
        playlistVisibility: schema.liveTvPlaylists.visibility,
      })
      .from(schema.liveTvChannels)
      .innerJoin(
        schema.liveTvPlaylists,
        eq(schema.liveTvPlaylists.id, schema.liveTvChannels.playlistId),
      )
      .where(and(...conditions))
      .orderBy(
        sql`${schema.liveTvChannels.channelNumber} ASC NULLS LAST`,
        asc(schema.liveTvChannels.sortOrder),
        asc(schema.liveTvChannels.name),
      )
      .limit(query.limit ?? 150);

    if (channelRows.length === 0) {
      return {
        windowStart: windowStart.toISOString(),
        windowEnd: windowEnd.toISOString(),
        serverNow: now.toISOString(),
        groups,
        channels: [],
      };
    }

    const channelIds = channelRows.map((r) => r.channel.id);
    // Fetch programs overlapping either [windowStart, windowEnd] or [now, now + 4h] for accurate Now/Next
    const effectiveQueryStart = now < windowStart ? now : windowStart;
    const effectiveQueryEnd =
      new Date(now.getTime() + 4 * 3600_000) > windowEnd
        ? new Date(now.getTime() + 4 * 3600_000)
        : windowEnd;

    const programRows = await this.db
      .select()
      .from(schema.liveTvPrograms)
      .where(
        and(
          inArray(schema.liveTvPrograms.channelId, channelIds),
          gt(schema.liveTvPrograms.endsAt, effectiveQueryStart),
          lt(schema.liveTvPrograms.startsAt, effectiveQueryEnd),
        ),
      )
      .orderBy(asc(schema.liveTvPrograms.startsAt));

    const programsByChannel = new Map<
      string,
      (typeof schema.liveTvPrograms.$inferSelect)[]
    >();
    for (const p of programRows) {
      const list = programsByChannel.get(p.channelId) ?? [];
      list.push(p);
      programsByChannel.set(p.channelId, list);
    }

    const entries: LiveTvGuideChannelEntry[] = channelRows.map(
      ({ channel, playlistName, playlistVisibility }) => {
        const allProgs = programsByChannel.get(channel.id) ?? [];
        const nowProg =
          allProgs.find((p) => p.startsAt <= now && p.endsAt > now) ?? null;
        const nextProg =
          allProgs.find(
            (p) =>
              p.startsAt > (nowProg ? nowProg.startsAt : now) &&
              p.id !== nowProg?.id,
          ) ?? null;
        const windowProgs = allProgs.filter(
          (p) => p.endsAt > windowStart && p.startsAt < windowEnd,
        );

        return {
          id: channel.id,
          playlistId: channel.playlistId,
          playlistName,
          playlistVisibility: playlistVisibility as LiveTvVisibility,
          name: channel.name,
          channelNumber: channel.channelNumber ?? null,
          groupTitle: channel.groupTitle ?? null,
          logoUrl: channel.logoUrl
            ? `/api/v1/tv/live/channels/${channel.id}/logo`
            : null,
          mediaKind: (channel.mediaKind as LiveTvMediaKind) ?? "video",
          streamFormat:
            (channel.streamFormat as LiveTvStreamFormat) ?? "unknown",
          catchupDays: channel.catchupDays ?? null,
          favorite: favoriteChannelIds.has(channel.id),
          nowPlaying: nowProg
            ? {
                id: nowProg.id,
                title: nowProg.title,
                description: nowProg.description,
                category: nowProg.category ?? null,
                startsAt: nowProg.startsAt.toISOString(),
                endsAt: nowProg.endsAt.toISOString(),
              }
            : null,
          whatsNext: nextProg
            ? {
                id: nextProg.id,
                title: nextProg.title,
                startsAt: nextProg.startsAt.toISOString(),
                endsAt: nextProg.endsAt.toISOString(),
              }
            : null,
          programs: windowProgs.map((p) => ({
            id: p.id,
            title: p.title,
            description: p.description,
            category: p.category ?? null,
            episodeNum: p.episodeNum ?? null,
            startsAt: p.startsAt.toISOString(),
            endsAt: p.endsAt.toISOString(),
            catchupAvailable: resolveCatchupStreamUrl(channel, p) !== null,
          })),
        };
      },
    );

    return {
      windowStart: windowStart.toISOString(),
      windowEnd: windowEnd.toISOString(),
      serverNow: now.toISOString(),
      groups,
      channels: entries,
    };
  }

  async searchProgramsAndChannels(viewerUserId: string, q: string, limit = 30) {
    const pattern = `%${q}%`;
    const channels = await this.db
      .select({ channel: schema.liveTvChannels })
      .from(schema.liveTvChannels)
      .innerJoin(
        schema.liveTvPlaylists,
        eq(schema.liveTvPlaylists.id, schema.liveTvChannels.playlistId),
      )
      .where(
        and(
          this.playlistVisibilityClause(viewerUserId),
          eq(schema.liveTvChannels.enabled, true),
          or(
            ilike(schema.liveTvChannels.name, pattern),
            ilike(schema.liveTvChannels.groupTitle, pattern),
          ),
        ),
      )
      .orderBy(asc(schema.liveTvChannels.name))
      .limit(limit);

    const now = new Date();
    const programs = await this.db
      .select({
        program: schema.liveTvPrograms,
        channelName: schema.liveTvChannels.name,
        channelId: schema.liveTvChannels.id,
        mediaKind: schema.liveTvChannels.mediaKind,
      })
      .from(schema.liveTvPrograms)
      .innerJoin(
        schema.liveTvChannels,
        eq(schema.liveTvChannels.id, schema.liveTvPrograms.channelId),
      )
      .innerJoin(
        schema.liveTvPlaylists,
        eq(schema.liveTvPlaylists.id, schema.liveTvChannels.playlistId),
      )
      .where(
        and(
          this.playlistVisibilityClause(viewerUserId),
          eq(schema.liveTvChannels.enabled, true),
          gt(
            schema.liveTvPrograms.endsAt,
            new Date(now.getTime() - 24 * 3600_000),
          ),
          or(
            ilike(schema.liveTvPrograms.title, pattern),
            ilike(schema.liveTvPrograms.description, pattern),
            ilike(schema.liveTvPrograms.category, pattern),
          ),
        ),
      )
      .orderBy(asc(schema.liveTvPrograms.startsAt))
      .limit(limit);

    return {
      channels: channels.map((r) => this.toChannelPublic(r.channel)),
      programs: programs.map((r) => ({
        ...publicProgram(r.program),
        channelName: r.channelName,
        mediaKind: r.mediaKind as LiveTvMediaKind,
      })),
    };
  }

  async getPlaybackManifest(
    channelId: string,
    viewerUserId?: string,
  ): Promise<PlaybackManifest> {
    const { channel } = await this.requireChannelWithPlaylist(
      channelId,
      viewerUserId,
    );
    if (!channel.enabled) {
      throw new NotFoundError("Live TV channel not found");
    }

    const mediaKind =
      (channel.mediaKind as LiveTvMediaKind) === "audio" ? "audio" : "video";
    const format = (channel.streamFormat as LiveTvStreamFormat) ?? "unknown";
    const artworkUrl = channel.logoUrl
      ? `/api/v1/tv/live/channels/${channel.id}/logo`
      : undefined;

    let proxiedUrl: string;
    let mimeType: string | undefined;

    if (format === "audio" || (mediaKind === "audio" && format !== "hls")) {
      proxiedUrl = `/api/v1/tv/live/channels/${channel.id}/audio-stream`;
      mimeType = "audio/mpeg";
    } else if (format === "mpegts") {
      proxiedUrl = `/api/v1/tv/live/channels/${channel.id}/remux/index.m3u8`;
      mimeType = "application/vnd.apple.mpegurl";
    } else {
      proxiedUrl = `/api/v1/tv/live/channels/${channel.id}/hls.m3u8`;
      mimeType = "application/vnd.apple.mpegurl";
    }

    return {
      subject: { type: "live_tv_channel", id: channel.id },
      representationId: channel.id,
      title: channel.name,
      subtitle: channel.groupTitle ?? undefined,
      artworkUrl,
      mediaKind,
      sources: [
        {
          fileId: channel.id,
          url: proxiedUrl,
          mimeType,
        },
      ],
      sessionMode: "persistent",
    };
  }

  async getCatchupPlaybackManifest(
    channelId: string,
    programId: string,
    viewerUserId: string,
  ): Promise<PlaybackManifest> {
    const { channel, playlist } = await this.requireChannelWithPlaylist(
      channelId,
      viewerUserId,
    );
    if (!channel.enabled) throw new NotFoundError("Live TV channel not found");

    const program = await this.db.query.liveTvPrograms.findFirst({
      where: and(
        eq(schema.liveTvPrograms.id, programId),
        eq(schema.liveTvPrograms.channelId, channel.id),
      ),
    });
    if (!program) throw new NotFoundError("Program not found");

    const catchupUrl = resolveCatchupStreamUrl(channel, program);
    if (!catchupUrl) {
      throw new ValidationError(
        "Catch-up playback is not supported or has expired for this program",
      );
    }

    const scope = playlist.ownerUserId ?? "instance";
    const token = signHlsResourceToken(this.encryptionSecret, {
      cid: channel.id,
      pid: playlist.id,
      scope,
      u: catchupUrl,
      ttlSeconds: 3600,
    });

    const catchupDurationSeconds = Math.max(
      60,
      Math.round(
        (program.endsAt.getTime() - program.startsAt.getTime()) / 1000,
      ),
    );

    return {
      subject: { type: "live_tv_channel", id: channel.id },
      representationId: `${channel.id}:catchup:${program.id}`,
      title: `${program.title} (${channel.name})`,
      subtitle: "Catch-Up Replay",
      artworkUrl: channel.logoUrl
        ? `/api/v1/tv/live/channels/${channel.id}/logo`
        : undefined,
      mediaKind: channel.mediaKind === "audio" ? "audio" : "video",
      sources: [
        {
          fileId: program.id,
          url: `/api/v1/tv/live/channels/${channel.id}/hls-resource?token=${encodeURIComponent(token)}`,
          mimeType: "application/vnd.apple.mpegurl",
          durationSeconds: catchupDurationSeconds,
        },
      ],
      sessionMode: "ephemeral",
    };
  }

  // --- Validated Nested-Resource Stream Proxy Handlers ---

  async fetchProxiedHlsEntryManifest(
    channelId: string,
    viewerUserId: string,
  ): Promise<string> {
    const { channel, playlist } = await this.requireChannelWithPlaylist(
      channelId,
      viewerUserId,
    );
    if (!channel.enabled) throw new NotFoundError("Live TV channel not found");
    const auth = decryptIptvAuth(
      this.encryptionSecret,
      playlist.credentialsEncrypted,
    );
    const headers = buildIptvAuthHeaders(auth);
    const scope = playlist.ownerUserId ?? "instance";

    const { response, finalUrl } = await openValidatedLiveResource(
      channel.streamUrl,
      {
        allowHttp: true,
        headers,
        customAuthHeaderName: auth.headerName,
        timeoutMs: 12_000,
      },
    );
    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel().catch(() => undefined);
      throw new ServiceUnavailableError(
        `Upstream HLS stream returned HTTP ${response.status}`,
      );
    }

    const bytes = await readBoundedResponseBytes(
      response,
      MAX_HLS_MANIFEST_BYTES,
    );
    const text = bytes.toString("utf8");
    if (!text.trimStart().startsWith("#EXTM3U")) {
      throw new ValidationError(
        "Upstream response is not a valid HLS manifest",
      );
    }

    return rewriteHlsManifest(text, finalUrl, (nestedTargetUrl) => {
      const token = signHlsResourceToken(this.encryptionSecret, {
        cid: channel.id,
        pid: playlist.id,
        scope,
        u: nestedTargetUrl,
      });
      return `/api/v1/tv/live/channels/${channel.id}/hls-resource?token=${encodeURIComponent(token)}`;
    });
  }

  async fetchProxiedHlsNestedResource(
    channelId: string,
    token: string,
    viewerUserId: string,
    signal?: AbortSignal,
  ): Promise<
    | { kind: "manifest"; body: string }
    | { kind: "binary"; response: Response; contentType: string }
  > {
    const { channel, playlist } = await this.requireChannelWithPlaylist(
      channelId,
      viewerUserId,
    );
    if (!channel.enabled) throw new NotFoundError("Live TV channel not found");
    const scope = playlist.ownerUserId ?? "instance";

    const verified = verifyHlsResourceToken(this.encryptionSecret, token, {
      channelId: channel.id,
      playlistId: playlist.id,
      scope,
    });

    const auth = decryptIptvAuth(
      this.encryptionSecret,
      playlist.credentialsEncrypted,
    );
    // Only send playlist auth headers if the nested resource is on the exact same origin as the channel's stream URL
    let headers: Record<string, string> = {};
    try {
      if (new URL(verified.u).origin === new URL(channel.streamUrl).origin) {
        headers = buildIptvAuthHeaders(auth);
      }
    } catch {
      headers = {};
    }

    const { response, finalUrl } = await openValidatedLiveResource(verified.u, {
      allowHttp: true,
      headers,
      customAuthHeaderName: auth.headerName,
      timeoutMs: 15_000,
      signal,
    });

    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel().catch(() => undefined);
      throw new ServiceUnavailableError(
        `Upstream HLS resource returned HTTP ${response.status}`,
      );
    }

    const contentType = response.headers.get("content-type");
    if (looksLikeHlsManifest(contentType, finalUrl)) {
      const bytes = await readBoundedResponseBytes(
        response,
        MAX_HLS_MANIFEST_BYTES,
      );
      if (looksLikeHlsManifest(contentType, finalUrl, bytes)) {
        const rewritten = rewriteHlsManifest(
          bytes.toString("utf8"),
          finalUrl,
          (nestedUrl) => {
            const childToken = signHlsResourceToken(this.encryptionSecret, {
              cid: channel.id,
              pid: playlist.id,
              scope,
              u: nestedUrl,
            });
            return `/api/v1/tv/live/channels/${channel.id}/hls-resource?token=${encodeURIComponent(childToken)}`;
          },
        );
        return { kind: "manifest", body: rewritten };
      }
      // Binary payload despite .m3u extension fallback
      return {
        kind: "binary",
        response: new Response(new Uint8Array(bytes)),
        contentType: contentType ?? "application/octet-stream",
      };
    }

    return {
      kind: "binary",
      response,
      contentType: contentType ?? "video/mp2t",
    };
  }

  async openProxiedAudioStream(
    channelId: string,
    viewerUserId: string,
    signal?: AbortSignal,
  ): Promise<{
    response: Response;
    contentType: string;
    release: () => void;
  }> {
    const { channel, playlist } = await this.requireChannelWithPlaylist(
      channelId,
      viewerUserId,
    );
    if (!channel.enabled) throw new NotFoundError("Live TV channel not found");

    const activeDirect = this.activeDirectConnections.get(playlist.id) ?? 0;
    const activeRemux = this.remuxManager.getActiveConnectionsForPlaylist(
      playlist.id,
    );
    if (activeDirect + activeRemux >= playlist.maxConnections) {
      throw new ServiceUnavailableError(
        `IPTV source connection limit reached (${playlist.maxConnections} active stream(s))`,
      );
    }

    const auth = decryptIptvAuth(
      this.encryptionSecret,
      playlist.credentialsEncrypted,
    );
    const { response } = await openValidatedLiveResource(channel.streamUrl, {
      allowHttp: true,
      headers: buildIptvAuthHeaders(auth),
      customAuthHeaderName: auth.headerName,
      timeoutMs: 12_000,
      signal,
    });

    if (response.status < 200 || response.status >= 300 || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw new ServiceUnavailableError(
        `Upstream audio stream returned HTTP ${response.status}`,
      );
    }

    this.activeDirectConnections.set(playlist.id, activeDirect + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const cur = this.activeDirectConnections.get(playlist.id) ?? 1;
      if (cur <= 1) this.activeDirectConnections.delete(playlist.id);
      else this.activeDirectConnections.set(playlist.id, cur - 1);
    };

    return {
      response,
      contentType: response.headers.get("content-type") ?? "audio/mpeg",
      release,
    };
  }

  async getRemuxManifest(
    channelId: string,
    viewerUserId: string,
  ): Promise<string> {
    const { channel, playlist } = await this.requireChannelWithPlaylist(
      channelId,
      viewerUserId,
    );
    if (!channel.enabled) throw new NotFoundError("Live TV channel not found");

    const auth = decryptIptvAuth(
      this.encryptionSecret,
      playlist.credentialsEncrypted,
    );
    const ownerScope = playlist.ownerUserId ?? "instance";
    const session = await this.remuxManager.acquireOrReuseSession({
      channelId: channel.id,
      playlistId: playlist.id,
      ownerScope,
      streamUrl: channel.streamUrl,
      authHeaders: buildIptvAuthHeaders(auth),
      customAuthHeaderName: auth.headerName,
      maxConnections: playlist.maxConnections,
    });

    const raw = await fs.readFile(
      path.join(session.tempDir, "index.m3u8"),
      "utf8",
    );
    return raw.replace(
      /^(seg_\d+\.ts)$/gm,
      `/api/v1/tv/live/channels/${channel.id}/remux/${session.sessionId}/$1`,
    );
  }

  async getRemuxSegmentBytes(
    channelId: string,
    sessionId: string,
    segmentName: string,
    viewerUserId: string,
  ): Promise<Buffer> {
    if (!/^seg_\d{5}\.ts$/.test(segmentName)) {
      throw new ValidationError("Invalid segment filename");
    }
    const { channel, playlist } = await this.requireChannelWithPlaylist(
      channelId,
      viewerUserId,
    );
    const ownerScope = playlist.ownerUserId ?? "instance";
    const session = this.remuxManager.getSessionForAuthorizedViewer(sessionId, {
      channelId: channel.id,
      ownerScope,
    });
    return fs.readFile(path.join(session.tempDir, segmentName));
  }

  async getProxiedChannelLogo(
    channelId: string,
    viewerUserId: string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    const { channel } = await this.requireChannelWithPlaylist(
      channelId,
      viewerUserId,
    );
    if (!channel.logoUrl) {
      throw new NotFoundError("Channel has no logo");
    }

    const cached = this.logoCache.get(channel.id);
    if (cached && cached.expiresAt > Date.now()) {
      return { buffer: cached.buffer, contentType: cached.contentType };
    }

    const fetched = await fetchValidatedRasterLogo(channel.logoUrl);
    if (this.logoCache.size >= LOGO_CACHE_MAX_ENTRIES) {
      const oldestKey = this.logoCache.keys().next().value;
      if (oldestKey) this.logoCache.delete(oldestKey);
    }
    this.logoCache.set(channel.id, {
      buffer: fetched.buffer,
      contentType: fetched.contentType,
      expiresAt: Date.now() + LOGO_CACHE_TTL_MS,
    });
    return fetched;
  }

  // --- Due-Time Conditional Sync & Backoff ---

  async syncDuePlaylists(limit = 10): Promise<number> {
    const now = new Date();
    const due = await this.db
      .select({ id: schema.liveTvPlaylists.id })
      .from(schema.liveTvPlaylists)
      .where(
        and(
          eq(schema.liveTvPlaylists.sourceKind, "m3u"),
          eq(schema.liveTvPlaylists.syncInProgress, false),
          lte(schema.liveTvPlaylists.nextFetchAt, now),
        ),
      )
      .orderBy(asc(schema.liveTvPlaylists.nextFetchAt))
      .limit(limit);

    let synced = 0;
    for (const row of due) {
      try {
        await this.syncPlaylist(row.id);
        synced++;
      } catch {
        // Individual source error + backoff already persisted inside syncPlaylist
      }
    }
    return synced;
  }

  async syncPlaylist(
    playlistId: string,
    actor?: LiveTvViewerScope,
  ): Promise<number> {
    const playlist = actor
      ? await this.requirePlaylistWriteRow(playlistId, actor)
      : await this.requirePlaylistRow(playlistId, undefined);

    if (playlist.sourceKind !== "m3u") {
      throw new AppError(
        "LIVE_TV_SYNC_UNSUPPORTED",
        "Only M3U playlists can be synced",
        400,
      );
    }
    if (!playlist.sourceUrl) {
      throw new AppError(
        "LIVE_TV_SOURCE_MISSING",
        "Playlist has no source URL configured",
        400,
      );
    }

    await this.db
      .update(schema.liveTvPlaylists)
      .set({ syncInProgress: true, lastError: null, updatedAt: new Date() })
      .where(eq(schema.liveTvPlaylists.id, playlistId));

    const auth = decryptIptvAuth(
      this.encryptionSecret,
      playlist.credentialsEncrypted,
    );
    const baseHeaders = buildIptvAuthHeaders(auth);

    try {
      const m3uHeaders: Record<string, string> = { ...baseHeaders };
      if (playlist.etag) m3uHeaders["If-None-Match"] = playlist.etag;
      if (playlist.lastModified) {
        m3uHeaders["If-Modified-Since"] = playlist.lastModified;
      }

      let m3uStatus: number;
      let m3uHeadersOut: Headers;
      let m3uBodyText = "";
      if (playlist.sourceUrl.toLowerCase().startsWith("https://")) {
        const m3uOut = await outboundFetch(playlist.sourceUrl, {
          maxBytes: M3U_MAX_BYTES,
          maxRedirects: 5,
          headers: m3uHeaders,
          timeoutMs: 15_000,
        });
        m3uStatus = m3uOut.status;
        m3uHeadersOut = m3uOut.headers;
        m3uBodyText = m3uOut.body;
      } else {
        const m3uRes = await openValidatedLiveResource(playlist.sourceUrl, {
          allowHttp: true,
          headers: m3uHeaders,
          customAuthHeaderName: auth.headerName,
          timeoutMs: 15_000,
        });
        m3uStatus = m3uRes.response.status;
        m3uHeadersOut = m3uRes.response.headers;
        if (m3uStatus >= 200 && m3uStatus < 300) {
          m3uBodyText = (
            await readBoundedResponseBytes(m3uRes.response, M3U_MAX_BYTES)
          ).toString("utf8");
        } else {
          await m3uRes.response.body?.cancel().catch(() => undefined);
        }
      }

      if (m3uStatus === 429 || m3uStatus === 503) {
        const retryMs = parseRetryAfterMs(m3uHeadersOut.get("retry-after"));
        const err = new Error(`HTTP ${m3uStatus}`);
        (
          err as Error & { retryAfterMs?: number; httpStatus?: number }
        ).retryAfterMs = retryMs ?? undefined;
        (err as Error & { httpStatus?: number }).httpStatus = m3uStatus;
        throw err;
      }

      let parsedEntries: ReturnType<typeof parseM3uDocument>["entries"] | null =
        null;
      let discoveredHeaderEpgUrl: string | null =
        playlist.autoDiscoveredEpgUrl ?? null;
      let nextEtag = playlist.etag;
      let nextLastModified = playlist.lastModified;

      if (m3uStatus === 304) {
        // Unchanged
      } else if (m3uStatus >= 200 && m3uStatus < 300) {
        nextEtag = m3uHeadersOut.get("etag") ?? null;
        nextLastModified = m3uHeadersOut.get("last-modified") ?? null;
        const doc = parseM3uDocument(m3uBodyText);
        if (!doc.entries.length) {
          throw new Error("No channels in playlist");
        }
        parsedEntries = doc.entries;
        if (doc.headerEpgUrl) {
          discoveredHeaderEpgUrl = doc.headerEpgUrl;
        }
      } else {
        const err = new Error(`HTTP ${m3uStatus}`);
        (err as Error & { httpStatus?: number }).httpStatus = m3uStatus;
        throw err;
      }

      const effectiveEpgUrl = playlist.epgUrl ?? discoveredHeaderEpgUrl;
      let guideProgramsByTvgKey: Map<string, ParsedXmltvProgram[]> | null =
        null;
      const guideDisplayNameToTvgKey = new Map<string, string>();
      let nextEpgEtag = playlist.epgEtag;
      let nextEpgLastModified = playlist.epgLastModified;

      if (effectiveEpgUrl) {
        const epgHeaders: Record<string, string> = { ...baseHeaders };
        // Only send conditional EPG headers when M3U itself was also 304 unchanged
        if (m3uStatus === 304) {
          if (playlist.epgEtag) epgHeaders["If-None-Match"] = playlist.epgEtag;
          if (playlist.epgLastModified) {
            epgHeaders["If-Modified-Since"] = playlist.epgLastModified;
          }
        }
        let epgStatus: number;
        let epgHeadersOut: Headers;
        let epgBodyText = "";
        if (effectiveEpgUrl.toLowerCase().startsWith("https://")) {
          const epgOut = await outboundFetch(effectiveEpgUrl, {
            maxBytes: XMLTV_MAX_BYTES,
            maxRedirects: 5,
            headers: epgHeaders,
            timeoutMs: 20_000,
          });
          epgStatus = epgOut.status;
          epgHeadersOut = epgOut.headers;
          epgBodyText = epgOut.body;
        } else {
          const epgRes = await openValidatedLiveResource(effectiveEpgUrl, {
            allowHttp: true,
            headers: epgHeaders,
            customAuthHeaderName: auth.headerName,
            timeoutMs: 20_000,
          });
          epgStatus = epgRes.response.status;
          epgHeadersOut = epgRes.response.headers;
          if (epgStatus >= 200 && epgStatus < 300) {
            epgBodyText = (
              await readBoundedResponseBytes(epgRes.response, XMLTV_MAX_BYTES)
            ).toString("utf8");
          } else {
            await epgRes.response.body?.cancel().catch(() => undefined);
          }
        }

        if (epgStatus === 304) {
          // Unchanged
        } else if (epgStatus >= 200 && epgStatus < 300) {
          nextEpgEtag = epgHeadersOut.get("etag") ?? null;
          nextEpgLastModified = epgHeadersOut.get("last-modified") ?? null;
          const guideDoc = parseGuideDocument(epgBodyText);
          guideProgramsByTvgKey = new Map();
          for (const [chId, meta] of guideDoc.channels.entries()) {
            const normId = chId.toLowerCase();
            for (const dn of meta.displayNames) {
              guideDisplayNameToTvgKey.set(dn.toLowerCase(), normId);
            }
          }
          for (const program of guideDoc.programs) {
            const key = program.tvgId.toLowerCase();
            const list = guideProgramsByTvgKey.get(key) ?? [];
            list.push(program);
            guideProgramsByTvgKey.set(key, list);
          }
        } else {
          throw new Error(`Guide HTTP ${epgStatus}`);
        }
      }

      const nextFetchAt = new Date(
        Date.now() + (playlist.refreshIntervalMinutes ?? 360) * 60_000,
      );

      let finalCount = 0;
      await this.db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(schema.liveTvPlaylists)
          .where(eq(schema.liveTvPlaylists.id, playlistId))
          .for("update");
        if (
          !current ||
          current.sourceKind !== playlist.sourceKind ||
          current.sourceUrl !== playlist.sourceUrl ||
          current.epgUrl !== playlist.epgUrl
        ) {
          throw new AppError(
            "LIVE_TV_SOURCE_CHANGED",
            "Playlist source changed during refresh. Retry the sync.",
            409,
          );
        }

        const existing = await tx
          .select()
          .from(schema.liveTvChannels)
          .where(eq(schema.liveTvChannels.playlistId, playlistId))
          .orderBy(asc(schema.liveTvChannels.sortOrder));

        let activeChannels = existing;

        let preservedProgramsByTvgKey: Map<
          string,
          (typeof schema.liveTvPrograms.$inferSelect)[]
        > | null = null;
        if (
          parsedEntries !== null &&
          guideProgramsByTvgKey === null &&
          existing.length > 0
        ) {
          const oldPrograms = await tx
            .select()
            .from(schema.liveTvPrograms)
            .where(
              inArray(
                schema.liveTvPrograms.channelId,
                existing.map((c) => c.id),
              ),
            );
          if (oldPrograms.length > 0) {
            const oldChannelById = new Map(existing.map((c) => [c.id, c]));
            preservedProgramsByTvgKey = new Map();
            for (const prog of oldPrograms) {
              const ch = oldChannelById.get(prog.channelId);
              const key = (ch?.tvgId || ch?.tvgName || ch?.name || "")
                .toLowerCase()
                .trim();
              if (!key) continue;
              const arr = preservedProgramsByTvgKey.get(key) ?? [];
              arr.push(prog);
              preservedProgramsByTvgKey.set(key, arr);
            }
          }
        }

        if (parsedEntries !== null) {
          type Channel = (typeof existing)[number];
          const remaining = new Set(existing);
          const matched = new Map<number, Channel>();
          for (const key of [
            (
              ch: { streamUrl: string; name: string; tvgId?: string | null },
              order: number,
            ) =>
              JSON.stringify([ch.streamUrl, ch.tvgId ?? null, ch.name, order]),
            (ch: { streamUrl: string; name: string; tvgId?: string | null }) =>
              JSON.stringify([ch.streamUrl, ch.tvgId ?? null, ch.name]),
            (ch: { streamUrl: string; name: string }) =>
              JSON.stringify([ch.streamUrl, ch.name]),
          ]) {
            const byKey = new Map<string, Channel | null>();
            for (const ch of remaining) {
              const id = key(ch, ch.sortOrder);
              if (id) byKey.set(id, byKey.has(id) ? null : ch);
            }
            const pending = new Map<string, number | null>();
            parsedEntries.forEach((entry, index) => {
              if (matched.has(index)) return;
              const id = key(entry, index);
              if (id) pending.set(id, pending.has(id) ? null : index);
            });
            for (const [id, index] of pending) {
              const ch = byKey.get(id);
              if (ch && index != null) {
                matched.set(index, ch);
                remaining.delete(ch);
              }
            }
          }

          const newChannelRows = parsedEntries.map((entry, sortOrder) => {
            const old = matched.get(sortOrder);
            return {
              id: old?.id ?? generateId(),
              playlistId,
              name: entry.name,
              channelNumber: entry.channelNumber ?? null,
              groupTitle: entry.groupTitle ?? null,
              logoUrl: entry.logoUrl ?? null,
              streamUrl: entry.streamUrl,
              tvgId: entry.tvgId ?? null,
              tvgName: entry.tvgName ?? null,
              mediaKind: entry.mediaKind,
              streamFormat: entry.streamFormat,
              catchupMode: entry.catchupMode ?? null,
              catchupDays: entry.catchupDays ?? null,
              catchupSource: entry.catchupSource ?? null,
              sortOrder,
              enabled: old?.enabled ?? true,
              createdAt: old?.createdAt ?? new Date(),
              updatedAt: new Date(),
            };
          });

          await tx
            .delete(schema.liveTvChannels)
            .where(eq(schema.liveTvChannels.playlistId, playlistId));
          for (let i = 0; i < newChannelRows.length; i += 500) {
            await tx
              .insert(schema.liveTvChannels)
              .values(newChannelRows.slice(i, i + 500));
          }
          activeChannels = newChannelRows;
        }

        finalCount = activeChannels.length;

        if (guideProgramsByTvgKey !== null && activeChannels.length > 0) {
          if (parsedEntries === null) {
            await tx.delete(schema.liveTvPrograms).where(
              inArray(
                schema.liveTvPrograms.channelId,
                activeChannels.map((c) => c.id),
              ),
            );
          }

          let batch: (typeof schema.liveTvPrograms.$inferInsert)[] = [];
          let totalInserted = 0;
          for (const channel of activeChannels) {
            const lookupKey =
              (channel.tvgId &&
              guideProgramsByTvgKey.has(channel.tvgId.toLowerCase())
                ? channel.tvgId.toLowerCase()
                : null) ??
              (channel.tvgName
                ? guideDisplayNameToTvgKey.get(channel.tvgName.toLowerCase())
                : null) ??
              guideDisplayNameToTvgKey.get(channel.name.toLowerCase()) ??
              null;

            if (!lookupKey) continue;
            for (const prog of guideProgramsByTvgKey.get(lookupKey) ?? []) {
              if (++totalInserted > 50_000) {
                throw new Error("Too many TV guide entries");
              }
              batch.push({
                id: generateId(),
                channelId: channel.id,
                title: prog.title,
                description: prog.description,
                category: prog.category,
                episodeNum: prog.episodeNum,
                iconUrl: prog.iconUrl,
                startsAt: prog.startsAt,
                endsAt: prog.endsAt,
                programKey: `${channel.tvgId || channel.id}:${prog.startsAt.toISOString()}`,
              });
              if (batch.length === 500) {
                await tx.insert(schema.liveTvPrograms).values(batch);
                batch = [];
              }
            }
          }
          if (batch.length) {
            await tx.insert(schema.liveTvPrograms).values(batch);
          }
        } else if (
          preservedProgramsByTvgKey &&
          preservedProgramsByTvgKey.size > 0 &&
          activeChannels.length > 0
        ) {
          let batch: (typeof schema.liveTvPrograms.$inferInsert)[] = [];
          for (const channel of activeChannels) {
            const key = (channel.tvgId || channel.tvgName || channel.name || "")
              .toLowerCase()
              .trim();
            const list = key ? preservedProgramsByTvgKey.get(key) : undefined;
            if (!list) continue;
            for (const prog of list) {
              batch.push({
                id: prog.id,
                channelId: channel.id,
                title: prog.title,
                description: prog.description,
                category: prog.category,
                episodeNum: prog.episodeNum,
                iconUrl: prog.iconUrl,
                startsAt: prog.startsAt,
                endsAt: prog.endsAt,
                programKey:
                  prog.programKey ??
                  `${channel.tvgId || channel.id}:${prog.startsAt.toISOString()}`,
                createdAt: prog.createdAt,
              });
              if (batch.length === 500) {
                await tx.insert(schema.liveTvPrograms).values(batch);
                batch = [];
              }
            }
          }
          if (batch.length) {
            await tx.insert(schema.liveTvPrograms).values(batch);
          }
        }

        await tx
          .update(schema.liveTvPlaylists)
          .set({
            syncInProgress: false,
            lastSyncedAt: new Date(),
            lastError: null,
            lastHttpStatus: m3uStatus,
            consecutiveFailures: 0,
            autoDiscoveredEpgUrl: discoveredHeaderEpgUrl,
            etag: nextEtag,
            lastModified: nextLastModified,
            epgEtag: nextEpgEtag,
            epgLastModified: nextEpgLastModified,
            nextFetchAt,
            updatedAt: new Date(),
          })
          .where(eq(schema.liveTvPlaylists.id, playlistId));
      });

      return finalCount;
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : "Sync failed";
      const safeMessage = redactIptvText(rawMessage);
      const failures = (playlist.consecutiveFailures ?? 0) + 1;
      const retryAfterMs =
        (err as { retryAfterMs?: number })?.retryAfterMs ??
        Math.min(15 * 60_000 * 2 ** Math.min(failures - 1, 5), 24 * 3600_000);
      const httpStatus = (err as { httpStatus?: number })?.httpStatus ?? null;

      await this.db
        .update(schema.liveTvPlaylists)
        .set({
          syncInProgress: false,
          lastError: safeMessage,
          lastHttpStatus: httpStatus,
          consecutiveFailures: failures,
          nextFetchAt: new Date(Date.now() + retryAfterMs),
          updatedAt: new Date(),
        })
        .where(eq(schema.liveTvPlaylists.id, playlistId));
      if (err instanceof AppError) {
        throw err;
      }
      throw new AppError("LIVE_TV_SYNC_FAILED", safeMessage, 400);
    }
  }

  // --- Actual Authorized Consumption Logging (Zero Unattended / Zero Double-Counting) ---

  async logConsumptionEvent(
    userId: string,
    input: {
      sourceType: "live_tv_channel" | "feylore_channel";
      sourceId: string;
      underlyingWorkType?: string;
      underlyingWorkId?: string;
      actualSeconds: number;
      mediaKind: "video" | "audio";
      clientSessionId?: string;
    },
  ): Promise<{ recordedSeconds: number; deduplicated: boolean }> {
    if (input.sourceType === "live_tv_channel") {
      await this.requireChannelWithPlaylist(input.sourceId, userId);
    }

    // If underlyingWorkType is a local media item (movie, tv_episode, track, podcast_episode, audiobook),
    // PlaybackProvider already reports progress/history for that item when played directly; only record
    // channel-level live_tv consumption_sessions and deduplicate by clientSessionId!
    if (input.clientSessionId) {
      const existing = await this.db.query.consumptionSessions.findFirst({
        where: and(
          eq(schema.consumptionSessions.userId, userId),
          eq(schema.consumptionSessions.mediaType, "live_tv"),
          eq(
            schema.consumptionSessions.externalRecordId,
            input.clientSessionId,
          ),
        ),
      });
      if (existing) {
        const nextSeconds = Math.min(
          86_400,
          Math.max(existing.activeDurationSeconds ?? 0, input.actualSeconds),
        );
        const now = new Date();
        await this.db
          .update(schema.consumptionSessions)
          .set({
            activeDurationSeconds: nextSeconds,
            elapsedSeconds: nextSeconds,
            contentDurationConsumedSeconds: nextSeconds,
            endedAt: now,
            updatedAt: now,
          })
          .where(eq(schema.consumptionSessions.id, existing.id));
        return { recordedSeconds: nextSeconds, deduplicated: true };
      }
    }

    const now = new Date();
    await this.db.insert(schema.consumptionSessions).values({
      id: generateId(),
      userId,
      mediaType: "live_tv",
      workType: input.sourceType,
      workId: input.sourceId,
      status: "ended",
      startedAt: new Date(now.getTime() - input.actualSeconds * 1000),
      endedAt: now,
      elapsedSeconds: input.actualSeconds,
      activeDurationSeconds: input.actualSeconds,
      contentDurationConsumedSeconds: input.actualSeconds,
      intervalPrecision: "unknown",
      sourceType: "feylore_live_tv",
      sourceApp: input.mediaKind,
      clientId: input.clientSessionId ?? null,
      externalRecordId: input.clientSessionId ?? null,
      provenance: "observed",
      domainMetadataJson: {
        mediaKind: input.mediaKind,
        underlyingWorkType: input.underlyingWorkType ?? null,
        underlyingWorkId: input.underlyingWorkId ?? null,
      },
    });
    return { recordedSeconds: input.actualSeconds, deduplicated: false };
  }

  private toPlaylistPublic(
    playlist: typeof schema.liveTvPlaylists.$inferSelect,
    channelCount: number,
  ): LiveTvPlaylistPublic {
    return {
      id: playlist.id,
      ownerUserId: playlist.ownerUserId ?? null,
      visibility: (playlist.visibility as LiveTvVisibility) ?? "instance",
      name: playlist.name,
      sourceKind: playlist.sourceKind as LiveTvSourceKind,
      hasSourceUrl: Boolean(playlist.sourceUrl),
      epgUrl: playlist.epgUrl ? redactIptvText(playlist.epgUrl) : null,
      autoDiscoveredEpgUrl: playlist.autoDiscoveredEpgUrl
        ? redactIptvText(playlist.autoDiscoveredEpgUrl)
        : null,
      authType: (playlist.authType as LiveTvAuthType) ?? "none",
      hasCredentials: Boolean(playlist.credentialsEncrypted),
      maxConnections: playlist.maxConnections ?? 2,
      refreshIntervalMinutes: playlist.refreshIntervalMinutes ?? 360,
      syncInProgress: playlist.syncInProgress,
      lastSyncedAt: playlist.lastSyncedAt?.toISOString() ?? null,
      lastError: playlist.lastError ? redactIptvText(playlist.lastError) : null,
      lastHttpStatus: playlist.lastHttpStatus ?? null,
      consecutiveFailures: playlist.consecutiveFailures ?? 0,
      nextFetchAt: playlist.nextFetchAt?.toISOString() ?? null,
      channelCount,
      createdAt: playlist.createdAt.toISOString(),
      updatedAt: playlist.updatedAt.toISOString(),
    };
  }

  private toChannelPublic(
    channel: typeof schema.liveTvChannels.$inferSelect,
  ): LiveTvChannelPublic {
    return {
      id: channel.id,
      playlistId: channel.playlistId,
      name: channel.name,
      channelNumber: channel.channelNumber ?? null,
      groupTitle: channel.groupTitle,
      logoUrl: channel.logoUrl
        ? `/api/v1/tv/live/channels/${channel.id}/logo`
        : null,
      mediaKind: (channel.mediaKind as LiveTvMediaKind) ?? "video",
      streamFormat: (channel.streamFormat as LiveTvStreamFormat) ?? "unknown",
      catchupDays: channel.catchupDays ?? null,
      tvgId: channel.tvgId,
      sortOrder: channel.sortOrder,
      enabled: channel.enabled,
    };
  }
}
