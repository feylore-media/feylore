import { z } from "zod";

export function publicationToolSettings() {
  return z
    .object({
      timeoutMs: z.coerce.number().int().min(1000).max(3600000),
      memoryMiB: z.coerce.number().int().min(256).max(4096),
      maxBytes: z.coerce
        .number()
        .int()
        .min(1024 * 1024)
        .max(4 * 1024 ** 3),
    })
    .parse({
      timeoutMs: process.env.CONVERSION_TIMEOUT_MS ?? 180000,
      memoryMiB: process.env.CONVERSION_MEMORY_MIB ?? 1024,
      maxBytes: process.env.CONVERSION_MAX_BYTES ?? 512 * 1024 ** 2,
    });
}
