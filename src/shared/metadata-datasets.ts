import { z } from "zod";
import type {
  MetadataFetchContext,
  MetadataProviderResult,
} from "./metadata-contract/index.js";

export const retrievalPolicySchema = z.enum([
  "local-cache-remote",
  "local-cache",
  "local-only",
  "embedded-only",
]);
export type MetadataRetrievalPolicy = z.infer<typeof retrievalPolicySchema>;
export interface DatasetRelease {
  version: string;
  url: string;
  sha256?: string;
  bytes?: number;
  mirrorPath?: string;
  modifiedAt?: string;
}
export interface DatasetRecord {
  id: string;
  kind: string;
  document: Record<string, unknown>;
  keys: string[];
}
export interface DatasetReader {
  find(key: string, limit?: number): Promise<DatasetRecord[]>;
  get(id: string): Promise<DatasetRecord | undefined>;
}
export interface ProviderDataset {
  id: string;
  name: string;
  license: string;
  documentation: string;
  format: string;
  containers: Array<"plain" | "gzip" | "tar.xz">;
  archiveEntry?: string;
  /** Official discovery stays provider-owned; every fetch uses the shared client. */
  check(http: {
    text(url: string): Promise<string>;
    head(url: string): Promise<Headers>;
  }): Promise<DatasetRelease>;
  parse(line: string): DatasetRecord | null;
  lookup(
    context: MetadataFetchContext,
    reader: DatasetReader,
  ): Promise<MetadataProviderResult | null>;
}
export const datasetConfigSchema = z.object({
  updatePolicy: z.enum(["manual", "notify", "automatic"]).default("manual"),
  updateActorUserId: z.uuid().nullable().default(null),
  mirror: z.url().optional(),
  maxDownloadBytes: z
    .number()
    .int()
    .min(1024)
    .max(1024 ** 4)
    .default(40 * 1024 ** 3),
  maxExpandedBytes: z
    .number()
    .int()
    .min(1024)
    .max(4 * 1024 ** 4)
    .default(400 * 1024 ** 3),
  maxIndexBytes: z
    .number()
    .int()
    .min(1024)
    .max(4 * 1024 ** 4)
    .default(100 * 1024 ** 3),
  maxRecords: z.number().int().min(1).max(500_000_000).default(100_000_000),
  minFreeBytes: z
    .number()
    .int()
    .min(0)
    .max(1024 ** 4)
    .default(1024 ** 3),
  retainDownload: z.boolean().default(false),
});
export const datasetImportSchema = z.object({
  version: z.string().min(1).max(100),
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("download") }),
    z.object({
      kind: z.literal("local"),
      storageLocationId: z.uuid(),
      relativePath: z.string().min(1).max(1024),
    }),
  ]),
  sha256: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
});
