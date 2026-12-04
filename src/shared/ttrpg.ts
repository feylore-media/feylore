import { z } from "zod";
export const ttrpgPublicationsQuery = z.object({
  libraryId: z.string().uuid().optional(),
  system: z.string().max(200).optional(),
  resourceType: z
    .enum([
      "core-rulebook",
      "adventure",
      "supplement",
      "setting",
      "bestiary",
      "map",
      "handout",
      "publication",
    ])
    .optional(),
  q: z.string().max(200).optional(),
  cursor: z
    .string()
    .regex(/^[a-z0-9]{6}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export interface TtrpgPublication {
  bookId: string;
  libraryId: string;
  title: string;
  slug: string;
  resourceType: string;
  metadata: {
    system?: string;
    publisher?: string;
    edition?: string;
    series?: string;
    tags?: string[];
  };
  coverFileId: string | null;
  href: string;
}
