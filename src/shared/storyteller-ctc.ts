import { z } from "zod";

export const ctcPolicySchema = z
  .object({
    mode: z
      .enum(["disabled", "remote", "local", "precomputed"])
      .default("disabled"),
    model: z.enum(["quartznet15x5", "mms"]).default("quartznet15x5"),
    language: z
      .string()
      .min(2)
      .max(64)
      .refine((tag) => {
        try {
          return Boolean(new Intl.Locale(tag).language);
        } catch {
          return false;
        }
      })
      .default("en"),
    device: z.enum(["cpu", "webgpu", "cuda"]).default("cpu"),
    precision: z.enum(["fp32", "fp16"]).default("fp32"),
    batchSize: z.number().int().min(1).max(32).default(1),
    decodingConcurrency: z.number().int().min(1).max(8).default(1),
    granularity: z.enum(["sentence", "word"]).default("sentence"),
    retainEmissions: z.boolean().default(true),
    automatic: z.boolean().default(false),
    companion: z.enum(["manual", "confirmed"]).default("manual"),
    confirmedPair: z
      .object({
        bookId: z.string().regex(/^[a-z0-9]{6}$/),
        audiobookRepresentationId: z.uuid(),
      })
      .strict()
      .optional(),
    failure: z.enum(["defer", "review", "skip"]).default("defer"),
  })
  .strict()
  .superRefine((value, ctx) => {
    let language: string;
    try {
      language = new Intl.Locale(value.language).language;
    } catch {
      return;
    }
    if (
      value.model === "quartznet15x5" &&
      ![
        "ar",
        "ca",
        "de",
        "en",
        "es",
        "fo",
        "fr",
        "hy",
        "is",
        "it",
        "kk",
        "mt",
        "pl",
        "pt",
        "ru",
        "zh",
        "ja",
      ].includes(language)
    )
      ctx.addIssue({
        code: "custom",
        message: "QuartzNet does not support this language",
        path: ["language"],
      });
    if (
      value.mode === "local" &&
      value.device === "cpu" &&
      value.precision !== "fp32"
    )
      ctx.addIssue({
        code: "custom",
        message: "CPU inference requires fp32",
        path: ["precision"],
      });
    if (
      value.automatic &&
      (value.mode === "disabled" ||
        value.mode === "precomputed" ||
        value.companion !== "confirmed" ||
        !value.confirmedPair)
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Automatic enhancement requires an enabled mode and confirmed companion",
        path: ["automatic"],
      });
  });
export type CtcPolicy = z.infer<typeof ctcPolicySchema>;
