import { z } from "zod";
export const catalogues = ["anilist", "mangadex", "metron"] as const;
export type Catalogue = (typeof catalogues)[number];
export const comicCapabilities = {
  anilist: {
    metadata: true,
    discovery: true,
    releases: false,
    content_access: false,
    personal_sync: false,
  },
  mangadex: {
    metadata: true,
    discovery: true,
    releases: true,
    content_access: false,
    personal_sync: false,
  },
  metron: {
    metadata: true,
    discovery: true,
    releases: false,
    content_access: false,
    personal_sync: false,
  },
  "embedded.comicinfo": {
    metadata: true,
    discovery: false,
    releases: false,
    content_access: false,
    personal_sync: false,
  },
  feed: {
    metadata: false,
    discovery: true,
    releases: true,
    content_access: false,
    personal_sync: false,
  },
} as const;
export const discoveryInput = z.object({
  provider: z.enum(catalogues),
  page: z.number().int().min(1).max(100).optional(),
  query: z.string().trim().min(2).max(128),
  token: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._~-]{8,512}$/)
    .optional(),
  id: z.string().max(64).optional(),
});
export type DiscoveryInput = z.infer<typeof discoveryInput>;
export interface Candidate {
  provider: Catalogue;
  id: string;
  title: string;
  series: string;
  url: string;
  aliases: string[];
  description?: string;
  language?: string;
  publisher?: string;
  imprint?: string;
  year?: number;
  date?: string;
  number?: string;
  volume?: string;
  collected?: boolean;
  coverDate?: string;
  publicationIds?: Record<string, string>;
  genres: string[];
  tags: string[];
  arcs: string[];
  relations: string[];
  credits: { name: string; role: string; id?: string }[];
  identifiers: Record<string, string>;
  match?: { id: string; slug: string; seriesId: string | null };
  feed?: { id: string; following: boolean; notify: boolean };
  wish?: boolean;
}
export interface Chapter {
  releaseKey: string;
  title: string;
  destination: string;
  publishedAt: string | null;
  issueNumber: string | null;
  language: string | null;
  translationGroup: string | null;
}
