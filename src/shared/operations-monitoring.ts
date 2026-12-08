import { z } from "zod";

export const operationalLogQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  severity: z.enum(["info", "warn", "error"]).optional(),
  component: z
    .string()
    .regex(/^[a-z0-9.-]{1,100}$/)
    .optional(),
  since: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
  run: z.uuid().optional(),
});
export const operationalRetentionSchema = z
  .object({
    days: z.number().int().min(1).max(365).default(14),
    maxRows: z.number().int().min(100).max(100000).default(10000),
  })
  .strict();
export interface OperationalLog {
  id: string;
  observedAt: string;
  severity: string;
  component: string;
  event: string;
  repetitions: number;
  context: Record<string, string | number>;
}
export interface OperationsObservation {
  observedAt: string;
  windowSeconds: number;
  sampleLimit: number;
  sampleTruncated: boolean;
  pending: number;
  dispatched: number;
  active: number;
  oldestPendingSeconds: number | null;
  queue: { state: string; count: number; oldestSeconds: number }[];
  ingestion: {
    pending: number;
    waiting: number;
    published: number;
    sampleCount: number;
    truncated: boolean;
    publicationsPerMinute: number;
  };
  attempts: {
    count: number;
    failures: number;
    retries: number;
    failureRate: number | null;
    retryRate: number | null;
  };
  stages: {
    stage: string;
    processor: string;
    count: number;
    averageMs: number;
  }[];
  resources: { resource: string; processor: string; used: number }[];
  temporary: {
    recordedBytes: number;
    reservedBytes: number;
    freeBytes: number | null;
  };
  workers: {
    id: string;
    heartbeatAt: string;
    stale: boolean;
    draining: boolean;
    handlers: string[];
  }[];
}
