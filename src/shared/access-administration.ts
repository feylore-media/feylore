import { z } from "zod";
export const administrationPageSchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().trim().max(120).default(""),
  status: z.enum(["active", "disabled"]).optional(),
  role: z.string().max(64).optional(),
});
export const roleDocumentSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
    description: z.string().max(500).nullable().default(null),
    permissions: z.array(z.string().max(100)).max(256).default([]),
  })
  .strict();
