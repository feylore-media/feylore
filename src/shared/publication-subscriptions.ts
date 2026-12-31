import { z } from "zod";
export const registerPublicationSchema = z
  .object({
    url: z.string().trim().url().max(2048),
    kind: z.enum(["issue", "chapter"]),
    private: z.boolean().default(false),
  })
  .strict();
export const publicationFollowSchema = z
  .object({ following: z.boolean(), notify: z.boolean().default(false) })
  .strict();
export interface SeriesFeed {
  id: string;
  title: string;
  kind: "issue" | "chapter";
  private: boolean;
  following: boolean;
  notify: boolean;
  failed: boolean;
  nextFetchAt: string | null;
}
export interface FeedRelease {
  chapterDetails?: import("./comic-discovery.js").Chapter | null;
  id: string;
  title: string;
  destination: string;
  publishedAt: string | null;
}
