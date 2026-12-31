import { and, desc, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { ForbiddenError } from "../../../shared/errors.js";
import type {
  ConversationExperienceLinkPublic,
  ExperienceExpansionKind,
} from "../../../shared/messaging.js";
import type { AuthUser } from "../authorization/service.js";
import type { MessagingService } from "./service.js";

/**
 * Non-destructive conversation-to-shared-experience linking and expansion.
 * Preserves the original conversation and its private history; never auto-enrolls
 * unwilling participants or exposes historical private messages to newly joined
 * Club/experience members.
 */
export class ConversationExpansionService {
  constructor(
    private readonly db: Database,
    private readonly messaging: MessagingService,
  ) {}

  async listLinks(
    viewer: AuthUser,
    conversationId: string,
  ): Promise<ConversationExperienceLinkPublic[]> {
    await this.messaging.requireParticipant(viewer.id, conversationId);
    const rows = await this.db
      .select()
      .from(schema.conversationExperienceLinks)
      .where(
        eq(schema.conversationExperienceLinks.conversationId, conversationId),
      )
      .orderBy(desc(schema.conversationExperienceLinks.createdAt));

    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversationId,
      experienceKind: r.experienceKind as ExperienceExpansionKind,
      experienceId: r.experienceId,
      createdByUserId: r.createdByUserId,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async linkExperience(
    viewer: AuthUser,
    conversationId: string,
    experienceKind: ExperienceExpansionKind,
    experienceId: string,
  ): Promise<ConversationExperienceLinkPublic> {
    const { part } = await this.messaging.requireParticipant(
      viewer.id,
      conversationId,
    );
    const conv = await this.db.query.conversations.findFirst({
      where: eq(schema.conversations.id, conversationId),
    });
    if (
      conv?.kind === "group" &&
      part.role !== "owner" &&
      part.role !== "admin"
    ) {
      throw new ForbiddenError(
        "Only group owners or admins can link shared experiences",
      );
    }

    const id = generateId();
    const now = new Date();
    await this.db
      .insert(schema.conversationExperienceLinks)
      .values({
        id,
        conversationId,
        experienceKind,
        experienceId,
        createdByUserId: viewer.id,
        createdAt: now,
      })
      .onConflictDoNothing();

    const row = await this.db.query.conversationExperienceLinks.findFirst({
      where: and(
        eq(schema.conversationExperienceLinks.conversationId, conversationId),
        eq(schema.conversationExperienceLinks.experienceKind, experienceKind),
        eq(schema.conversationExperienceLinks.experienceId, experienceId),
      ),
    });

    return {
      id: row?.id ?? id,
      conversationId,
      experienceKind,
      experienceId,
      createdByUserId: row?.createdByUserId ?? viewer.id,
      createdAt: (row?.createdAt ?? now).toISOString(),
    };
  }
}
