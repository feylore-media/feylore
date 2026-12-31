import { and, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors.js";
import {
  playlistCollaboratorSchema,
  updatePlaylistVisibilitySchema,
} from "../../../shared/social.js";
import type { AuthUser } from "../authorization/service.js";
import type { UserBlockService } from "../users/blocks-service.js";

export class MusicPlaylistSocialService {
  constructor(
    private readonly db: Database,
    private readonly blocks: UserBlockService,
  ) {}

  async updateVisibility(
    actor: AuthUser,
    playlistId: string,
    rawInput: unknown,
  ) {
    const input = updatePlaylistVisibilitySchema.parse(rawInput);
    const playlist = await this.db.query.musicPlaylists.findFirst({
      where: eq(schema.musicPlaylists.id, playlistId),
    });
    if (!playlist) throw new NotFoundError("Playlist not found");
    if (playlist.userId !== actor.id) {
      throw new ForbiddenError("Only the playlist owner can change visibility");
    }

    await this.db
      .update(schema.musicPlaylists)
      .set({ visibility: input.visibility, updatedAt: new Date() })
      .where(eq(schema.musicPlaylists.id, playlistId));

    return { id: playlistId, visibility: input.visibility };
  }

  async addCollaborator(
    actor: AuthUser,
    playlistId: string,
    rawInput: unknown,
  ) {
    const input = playlistCollaboratorSchema.parse(rawInput);
    const playlist = await this.db.query.musicPlaylists.findFirst({
      where: eq(schema.musicPlaylists.id, playlistId),
    });
    if (!playlist) throw new NotFoundError("Playlist not found");
    if (playlist.userId !== actor.id) {
      throw new ForbiddenError(
        "Only the playlist owner can manage collaborators",
      );
    }
    if (await this.blocks.isBlockedEitherWay(actor.id, input.userId)) {
      throw new ForbiddenError("Cannot add blocked user as collaborator");
    }

    const canEdit = input.role === "editor";
    await this.db
      .insert(schema.musicPlaylistCollaborators)
      .values({
        playlistId,
        userId: input.userId,
        canEdit,
      })
      .onConflictDoUpdate({
        target: [
          schema.musicPlaylistCollaborators.playlistId,
          schema.musicPlaylistCollaborators.userId,
        ],
        set: { canEdit },
      });

    return { playlistId, userId: input.userId, role: input.role };
  }

  async removeCollaborator(
    actor: AuthUser,
    playlistId: string,
    userId: string,
  ) {
    const playlist = await this.db.query.musicPlaylists.findFirst({
      where: eq(schema.musicPlaylists.id, playlistId),
    });
    if (!playlist) throw new NotFoundError("Playlist not found");
    if (playlist.userId !== actor.id && actor.id !== userId) {
      throw new ForbiddenError("Forbidden");
    }

    await this.db
      .delete(schema.musicPlaylistCollaborators)
      .where(
        and(
          eq(schema.musicPlaylistCollaborators.playlistId, playlistId),
          eq(schema.musicPlaylistCollaborators.userId, userId),
        ),
      );
    return { ok: true };
  }
}
