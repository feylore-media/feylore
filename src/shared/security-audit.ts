import { z } from "zod";
export const auditPageSchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  actor: z.uuid().optional(),
  action: z.string().max(120).optional(),
  resource: z.string().max(100).optional(),
  outcome: z.enum(["success", "denied", "failure", "recorded"]).optional(),
  since: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
});
export interface SecurityAuditEvent {
  id: string;
  actorUserId: string | null;
  type: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: string;
  createdAt: string;
  payload: Record<string, unknown>;
}
