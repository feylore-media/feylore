import { desc, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError } from "../../../shared/errors.js";
import {
  createContentReportSchema,
  moderationDecisionSchema,
} from "../../../shared/social.js";
import type { AuthUser } from "../authorization/service.js";

/**
 * Audited reported-content moderation service.
 *
 * Administrators review explicitly reported items via bounded context snapshots
 * captured at report time — never arbitrary browsing of private conversations.
 */
export class ModerationService {
  constructor(private readonly db: Database) {}

  async createReport(reporter: AuthUser, rawInput: unknown) {
    const input = createContentReportSchema.parse(rawInput);
    let snapshot: Record<string, unknown> | null = null;
    let reportedUserId: string | null = null;

    if (input.targetType === "comment") {
      const row = await this.db.query.socialComments.findFirst({
        where: eq(schema.socialComments.id, input.targetId),
      });
      if (!row) throw new NotFoundError("Reported comment not found");
      reportedUserId = row.authorUserId;
      snapshot = {
        targetType: row.targetType,
        targetId: row.targetId,
        excerpt: row.body.slice(0, 500),
        authorUserId: row.authorUserId,
      };
    } else if (input.targetType === "message") {
      const msg = await this.db.query.conversationMessages.findFirst({
        where: eq(schema.conversationMessages.id, input.targetId),
      });
      if (!msg) throw new NotFoundError("Reported message not found");
      reportedUserId = msg.senderUserId;
      snapshot = {
        conversationId: msg.conversationId,
        excerpt: msg.body.slice(0, 500),
        senderUserId: msg.senderUserId,
      };
    } else if (input.targetType === "user" || input.targetType === "profile") {
      const u = await this.db.query.users.findFirst({
        where: eq(schema.users.id, input.targetId),
      });
      if (!u) throw new NotFoundError("Reported user not found");
      reportedUserId = u.id;
      snapshot = {
        displayName: u.displayName,
        discriminator: u.discriminator,
        bio: u.bio?.slice(0, 300) ?? null,
      };
    }

    const id = generateId();
    await this.db.insert(schema.contentReports).values({
      id,
      reporterUserId: reporter.id,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      details: input.details ?? null,
      contextSnapshotJson: snapshot
        ? { ...snapshot, reportedUserId }
        : { reportedUserId },
      status: "open",
    });

    return { id, status: "open" as const };
  }

  async listReports(status = "open", limit = 50) {
    const bounded = Math.min(Math.max(limit, 1), 100);
    const rows = await this.db
      .select({
        id: schema.contentReports.id,
        targetType: schema.contentReports.targetType,
        targetId: schema.contentReports.targetId,
        reason: schema.contentReports.reason,
        details: schema.contentReports.details,
        status: schema.contentReports.status,
        reportedSnapshot: schema.contentReports.contextSnapshotJson,
        createdAt: schema.contentReports.createdAt,
        resolvedAt: schema.contentReports.reviewedAt,
        reporterId: schema.users.id,
        reporterDisplayName: schema.users.displayName,
        reporterDiscriminator: schema.users.discriminator,
        reporterProfileHandle: schema.users.profileHandle,
      })
      .from(schema.contentReports)
      .innerJoin(
        schema.users,
        eq(schema.contentReports.reporterUserId, schema.users.id),
      )
      .where(
        status === "all" ? undefined : eq(schema.contentReports.status, status),
      )
      .orderBy(desc(schema.contentReports.createdAt))
      .limit(bounded);

    return rows.map((row) => ({
      id: row.id,
      targetType: row.targetType,
      targetId: row.targetId,
      reason: row.reason,
      details: row.details,
      status: row.status,
      reportedSnapshot: row.reportedSnapshot,
      createdAt: row.createdAt.toISOString(),
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      reporter: {
        id: row.reporterId,
        displayName: row.reporterDisplayName,
        discriminator: row.reporterDiscriminator,
        profileHandle: row.reporterProfileHandle,
      },
    }));
  }

  async decideReport(moderator: AuthUser, reportId: string, rawInput: unknown) {
    const input = moderationDecisionSchema.parse(rawInput);
    const report = await this.db.query.contentReports.findFirst({
      where: eq(schema.contentReports.id, reportId),
    });
    if (!report) throw new NotFoundError("Report not found");

    const now = new Date();
    const targetUserId =
      typeof report.contextSnapshotJson?.reportedUserId === "string"
        ? report.contextSnapshotJson.reportedUserId
        : null;

    await this.db.transaction(async (tx) => {
      if (
        (input.actionType === "delete_content" ||
          input.actionType === "hide_content") &&
        report.targetType === "comment"
      ) {
        await tx
          .update(schema.socialComments)
          .set({ body: "", deletedAt: now })
          .where(eq(schema.socialComments.id, report.targetId));
      } else if (
        (input.actionType === "delete_content" ||
          input.actionType === "hide_content") &&
        report.targetType === "message"
      ) {
        await tx
          .update(schema.conversationMessages)
          .set({ body: "", deletedAt: now })
          .where(eq(schema.conversationMessages.id, report.targetId));
      }

      if (input.actionType === "suspend" && targetUserId) {
        await tx
          .update(schema.users)
          .set({
            disabledAt: now,
            disabledByUserId: moderator.id,
            updatedAt: now,
          })
          .where(eq(schema.users.id, targetUserId));
      }

      const nextStatus =
        input.actionType === "dismiss" ? "dismissed" : "resolved";

      await tx
        .update(schema.contentReports)
        .set({
          status: nextStatus,
          reviewedByUserId: moderator.id,
          reviewedAt: now,
          resolutionNote: input.reason ?? null,
        })
        .where(eq(schema.contentReports.id, reportId));

      await tx.insert(schema.moderationActions).values({
        id: generateId(),
        reportId,
        moderatorUserId: moderator.id,
        targetUserId,
        actionType: input.actionType,
        reason: input.reason ?? null,
        createdAt: now,
      });
    });

    return { ok: true };
  }
}
