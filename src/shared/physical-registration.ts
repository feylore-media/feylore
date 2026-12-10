import { z } from "zod";
import { normalizeBookIsbn } from "./isbn.js";

export const registrationIsbnSchema = z
  .string()
  .max(80)
  .transform((value, ctx) => {
    const isbn = normalizeBookIsbn(value);
    if (!isbn) {
      ctx.addIssue({
        code: "custom",
        message: "Enter a valid ISBN-10 or ISBN-13",
      });
      return z.NEVER;
    }
    return isbn;
  });
export const physicalSearchSchema = z
  .object({
    isbn: registrationIsbnSchema.optional(),
    title: z.string().trim().min(2).max(250).optional(),
    author: z.string().trim().max(250).optional(),
    providers: z.boolean().default(false),
  })
  .refine((value) => value.isbn || value.title, {
    message: "Enter an ISBN or title",
  });
export const physicalCopyDetailsSchema = z.object({
  manifestationId: z.uuid().nullable().optional(),
  format: z.string().trim().max(80).nullable().optional(),
  edition: z.string().trim().max(250).nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  condition: z.string().trim().max(120).nullable().optional(),
  isSigned: z.boolean().optional(),
  signer: z.string().trim().max(250).nullable().optional(),
  copyNumber: z.number().int().positive().nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});
export const physicalRegistrationSchema = z
  .object({
    // The copy UUID is also the persistent retry key; a fresh UUID intentionally adds another copy.
    copyId: z.uuid(),
    workId: z.string().length(6).optional(),
    reference: z
      .object({
        title: z.string().trim().min(1).max(250),
        authors: z.array(z.string().trim().min(1).max(250)).max(30).default([]),
      })
      .optional(),
    newEdition: z
      .object({
        label: z.string().trim().min(1).max(250),
        isbn: registrationIsbnSchema.optional(),
      })
      .optional(),
    copy: physicalCopyDetailsSchema,
  })
  .refine((v) => Boolean(v.workId) !== Boolean(v.reference), {
    message: "Choose an existing Work or create a reference",
  })
  .refine((v) => !(v.newEdition && v.copy.manifestationId), {
    message: "Choose an existing or new edition",
  });
export type PhysicalRegistration = z.infer<typeof physicalRegistrationSchema>;
export type PhysicalCopyDetails = z.infer<typeof physicalCopyDetailsSchema>;
export interface PhysicalCandidate {
  workId?: string;
  title: string;
  authors: string[];
  source: string;
  manifestations: {
    id: string;
    label: string | null;
    externalId: string | null;
  }[];
  isbn?: string;
  edition?: string;
}
export const physicalLoanSchema = z
  .object({
    borrowerName: z.string().trim().min(1).max(250),
    lentAt: z.iso.datetime().optional(),
    expectedReturnAt: z.iso.datetime().nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .refine(
    (v) =>
      !v.expectedReturnAt ||
      new Date(v.expectedReturnAt) >= new Date(v.lentAt ?? Date.now()),
    { message: "Expected return cannot precede lending" },
  );
