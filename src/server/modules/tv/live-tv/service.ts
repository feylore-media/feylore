import { and, eq, asc, count, desc, gt, lte } from "drizzle-orm";
import type { Database } from "../../../db/client.js";
import * as schema from "../../../db/schema.js";
import { generateId } from "../../../security/crypto.js";
import { NotFoundError, AppError } from "../../../../shared/errors.js";
import type {
  LiveTvPlaylistPublic,
  LiveTvChannelPublic,
  LiveTvSourceKind,
} from "../../../../shared/tv.js";
import type { PlaybackManifest } from "../../../../shared/playback.js";
import { outboundFetch } from "../../metadata/outbound-fetch.js";
import { parseGuide } from "./xmltv.js";
import { parseM3u } from "./m3u-parser.js";

const M3U_MAX_BYTES = 5 * 1024 * 1024;

function publicProgram(row: typeof schema.liveTvPrograms.$inferSelect) {
  const { id, channelId, title, description, startsAt, endsAt } = row;
  return {
    id,
    channelId,
    title,
    description,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
  };
}

export class LiveTvService {
  constructor(private readonly db: Database) {}

  async listPlaylists(): Promise<LiveTvPlaylistPublic[]> {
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
      .groupBy(schema.liveTvPlaylists.id)
      .orderBy(asc(schema.liveTvPlaylists.name));

    return rows.map((row) =>
      this.toPlaylistPublic(row.playlist, row.channelCount),
    );
  }

  async createPlaylist(input: {
    name: string;
    sourceKind: LiveTvSourceKind;
    sourceUrl?: string;
    epgUrl?: string;
    sourceConfig?: Record<string, unknown>;
  }): Promise<string> {
    const id = generateId();
    await this.db.insert(schema.liveTvPlaylists).values({
      id,
      name: input.name,
      sourceKind: input.sourceKind,
      sourceUrl: input.sourceUrl,
      epgUrl: input.epgUrl,
      sourceConfig: input.sourceConfig,
    });
    return id;
  }

  async getPlaylist(id: string): Promise<LiveTvPlaylistPublic> {
    const playlist = await this.db.query.liveTvPlaylists.findFirst({
      where: eq(schema.liveTvPlaylists.id, id),
    });
    if (!playlist) throw new NotFoundError("Live TV playlist not found");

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
      sourceUrl: string;
      epgUrl: string;
      sourceConfig: Record<string, unknown>;
    }>,
  ) {
    await this.getPlaylist(id);
    await this.db
      .update(schema.liveTvPlaylists)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(schema.liveTvPlaylists.id, id));
  }

  async deletePlaylist(id: string) {
    await this.getPlaylist(id);
    await this.db
      .delete(schema.liveTvPlaylists)
      .where(eq(schema.liveTvPlaylists.id, id));
  }

  async listChannels(playlistId: string): Promise<LiveTvChannelPublic[]> {
    await this.getPlaylist(playlistId);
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
      groupTitle?: string;
      logoUrl?: string;
      streamUrl: string;
      tvgId?: string;
      sortOrder?: number;
      enabled?: boolean;
    },
  ): Promise<string> {
    await this.getPlaylist(playlistId);
    const id = generateId();
    await this.db.insert(schema.liveTvChannels).values({
      id,
      playlistId,
      name: input.name,
      groupTitle: input.groupTitle,
      logoUrl: input.logoUrl,
      streamUrl: input.streamUrl,
      tvgId: input.tvgId,
      sortOrder: input.sortOrder ?? 0,
      enabled: input.enabled ?? true,
    });
    return id;
  }

  async getChannel(id: string): Promise<LiveTvChannelPublic> {
    const channel = await this.db.query.liveTvChannels.findFirst({
      where: eq(schema.liveTvChannels.id, id),
    });
    if (!channel) throw new NotFoundError("Live TV channel not found");
    const now = new Date();
    const current = await this.currentPrograms(channel.playlistId, id, now);
    const programs = schema.liveTvPrograms;
    const upcoming = await this.db
      .select()
      .from(programs)
      .where(and(eq(programs.channelId, id), gt(programs.startsAt, now)))
      .orderBy(asc(programs.startsAt))
      .limit(10);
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
      groupTitle: string;
      logoUrl: string;
      streamUrl: string;
      tvgId: string;
      sortOrder: number;
      enabled: boolean;
    }>,
  ) {
    const { playlistId } = await this.getChannel(id);
    await this.db.transaction(async (tx) => {
      // Coordinate with snapshot publication before reading or changing flags.
      await tx
        .select({ id: schema.liveTvPlaylists.id })
        .from(schema.liveTvPlaylists)
        .where(eq(schema.liveTvPlaylists.id, playlistId))
        .for("update");
      const [changed] = await tx
        .update(schema.liveTvChannels)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(schema.liveTvChannels.id, id))
        .returning({ id: schema.liveTvChannels.id });
      if (!changed) throw new NotFoundError("Live TV channel not found");
    });
  }

  async deleteChannel(id: string) {
    const { playlistId } = await this.getChannel(id);
    await this.db.transaction(async (tx) => {
      await tx
        .select({ id: schema.liveTvPlaylists.id })
        .from(schema.liveTvPlaylists)
        .where(eq(schema.liveTvPlaylists.id, playlistId))
        .for("update");
      const [removed] = await tx
        .delete(schema.liveTvChannels)
        .where(eq(schema.liveTvChannels.id, id))
        .returning({ id: schema.liveTvChannels.id });
      if (!removed) throw new NotFoundError("Live TV channel not found");
    });
  }

  async getPlaybackManifest(channelId: string): Promise<PlaybackManifest> {
    const channel = await this.db.query.liveTvChannels.findFirst({
      where: eq(schema.liveTvChannels.id, channelId),
    });
    if (!channel || !channel.enabled) {
      throw new NotFoundError("Live TV channel not found");
    }

    const isHls =
      channel.streamUrl.includes(".m3u8") ||
      channel.streamUrl.includes("m3u8?");

    return {
      subject: { type: "live_tv_channel", id: channel.id },
      representationId: channel.id,
      title: channel.name,
      subtitle: channel.groupTitle ?? undefined,
      artworkUrl: channel.logoUrl ?? undefined,
      mediaKind: "video",
      sources: [
        {
          fileId: channel.id,
          url: channel.streamUrl,
          mimeType: isHls ? "application/vnd.apple.mpegurl" : undefined,
        },
      ],
      sessionMode: "persistent",
    };
  }

  async syncPlaylist(playlistId: string): Promise<number> {
    const playlist = await this.db.query.liveTvPlaylists.findFirst({
      where: eq(schema.liveTvPlaylists.id, playlistId),
    });
    if (!playlist) throw new NotFoundError("Live TV playlist not found");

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

    try {
      const { status, body } = await outboundFetch(playlist.sourceUrl, {
        maxBytes: M3U_MAX_BYTES,
      });
      if (status < 200 || status >= 300) {
        throw new Error(`HTTP ${status}`);
      }

      const entries = parseM3u(body);
      if (!entries.length) throw new Error("No channels in playlist");
      const guide = new Map<string, ReturnType<typeof parseGuide>>();
      if (playlist.epgUrl) {
        const xml = await outboundFetch(playlist.epgUrl, {
          maxBytes: 8 * 1024 * 1024,
        });
        if (xml.status < 200 || xml.status >= 300)
          throw new Error(`Guide HTTP ${xml.status}`);
        for (const program of parseGuide(xml.body)) {
          const list = guide.get(program.tvgId) ?? [];
          list.push(program);
          guide.set(program.tvgId, list);
        }
      }

      // Publish channels and their guide together. Keep stable channel URLs
      // and user-disabled flags across refreshes of the same stream.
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
        )
          throw new AppError(
            "LIVE_TV_SOURCE_CHANGED",
            "Playlist source changed during refresh. Retry the sync.",
            409,
          );
        const existing = await tx
          .select()
          .from(schema.liveTvChannels)
          .where(eq(schema.liveTvChannels.playlistId, playlistId));
        // A stream can be shared by several listings. Match exact identities
        // first. Never move saved links to a different stream on feed labels alone.
        type Channel = (typeof existing)[number];
        const remaining = new Set(existing);
        const matched = new Map<number, Channel>();
        for (const key of [
          // Preserve duplicate listings in their previous order when even
          // their names, stream URLs and guide identifiers coincide.
          (
            ch: { streamUrl: string; name: string; tvgId?: string | null },
            order: number,
          ) => JSON.stringify([ch.streamUrl, ch.tvgId ?? null, ch.name, order]),
          (ch: { streamUrl: string; name: string; tvgId?: string | null }) =>
            JSON.stringify([ch.streamUrl, ch.tvgId ?? null, ch.name]),
          // A provider may add a guide ID without changing the station.
          (ch: { streamUrl: string; name: string }) =>
            JSON.stringify([ch.streamUrl, ch.name]),
        ]) {
          const byKey = new Map<string, Channel | null>();
          for (const ch of remaining) {
            const id = key(ch, ch.sortOrder);
            if (id) byKey.set(id, byKey.has(id) ? null : ch);
          }
          const pending = new Map<string, number | null>();
          entries.forEach((entry, index) => {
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
        const channels = entries.map((entry, sortOrder) => {
          const old = matched.get(sortOrder);
          return {
            ...entry,
            id: old?.id ?? generateId(),
            playlistId,
            sortOrder,
            enabled: old?.enabled ?? true,
          };
        });
        await tx
          .delete(schema.liveTvChannels)
          .where(eq(schema.liveTvChannels.playlistId, playlistId));
        for (let i = 0; i < channels.length; i += 500)
          await tx
            .insert(schema.liveTvChannels)
            .values(channels.slice(i, i + 500));
        let batch: (typeof schema.liveTvPrograms.$inferInsert)[] = [];
        let count = 0;
        for (const channel of channels) {
          if (!channel.tvgId) continue;
          for (const { title, description, startsAt, endsAt } of guide.get(
            channel.tvgId,
          ) ?? []) {
            if (++count > 50000) throw new Error("Too many TV guide entries");
            batch.push({
              id: generateId(),
              channelId: channel.id,
              title,
              description,
              startsAt,
              endsAt,
            });
            if (batch.length === 500) {
              await tx.insert(schema.liveTvPrograms).values(batch);
              batch = [];
            }
          }
        }
        if (batch.length) await tx.insert(schema.liveTvPrograms).values(batch);
        await tx
          .update(schema.liveTvPlaylists)
          .set({
            syncInProgress: false,
            lastSyncedAt: new Date(),
            lastError: null,
            updatedAt: new Date(),
          })
          .where(eq(schema.liveTvPlaylists.id, playlistId));
      });

      return entries.length;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Sync failed";
      await this.db
        .update(schema.liveTvPlaylists)
        .set({
          syncInProgress: false,
          lastError: message,
          updatedAt: new Date(),
        })
        .where(eq(schema.liveTvPlaylists.id, playlistId));
      throw err;
    }
  }

  private toPlaylistPublic(
    playlist: typeof schema.liveTvPlaylists.$inferSelect,
    channelCount: number,
  ): LiveTvPlaylistPublic {
    return {
      id: playlist.id,
      name: playlist.name,
      sourceKind: playlist.sourceKind as LiveTvSourceKind,
      epgUrl: playlist.epgUrl,
      syncInProgress: playlist.syncInProgress,
      lastSyncedAt: playlist.lastSyncedAt?.toISOString() ?? null,
      lastError: playlist.lastError,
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
      groupTitle: channel.groupTitle,
      logoUrl: channel.logoUrl,
      tvgId: channel.tvgId,
      sortOrder: channel.sortOrder,
      enabled: channel.enabled,
    };
  }
}
