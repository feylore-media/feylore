import { z } from "zod";
import { ValidationError } from "../../../shared/errors.js";
import type { ReadingProgressPublic } from "../../../shared/reading-progress.js";
import type { ReadingProgressService } from "../reading-progress/service.js";
import type { Principal } from "./catalog.js";

const fraction = z.number().min(0).max(1);
const document = z.object({
  modified: z.string().datetime({ offset: true }),
  device: z.object({
    id: z.string().min(1).max(96),
    name: z.string().min(1).max(128),
  }),
  locator: z.object({
    href: z.string().max(2048),
    type: z.string().max(128),
    locations: z.object({
      position: z.number().int().positive().optional(),
      progression: fraction.optional(),
      totalProgression: fraction.optional(),
    }),
  }),
  completed: z.boolean().optional(),
});
type Page = {
  resourceFingerprint?: string;
  contentRevision?: string;
  pageIndex: number;
  contentType: string;
};
export function progressionDocument(
  progress: ReadingProgressPublic,
  pages: Page[],
  path: string,
) {
  const index = pages.findIndex((p) =>
    progress.locator.resourceFingerprint
      ? p.resourceFingerprint === progress.locator.resourceFingerprint
      : p.pageIndex === progress.locator.pageIndex &&
        (!progress.locator.contentRevision ||
          p.contentRevision === progress.locator.contentRevision),
  );
  if (index < 0) return null;
  return {
    modified: progress.clientUpdatedAt ?? progress.updatedAt,
    device: {
      id: progress.lastClientId?.startsWith("opds:")
        ? progress.lastClientId.slice(5)
        : "feylore",
      name: "Feylore",
    },
    completed: !!progress.completedAt,
    locator: {
      type: pages[index]!.contentType,
      href: path + "/pages/" + index,
      locations: {
        position: index + 1,
        progression: progress.locator.progression ?? 0,
        totalProgression:
          progress.totalProgression ?? (index + 1) / pages.length,
      },
    },
  };
}
export async function writeProgress(
  service: ReadingProgressService,
  principal: Principal,
  rep: string,
  pages: Page[],
  path: string,
  body: unknown,
) {
  const input = document.parse(body);
  const { locator, modified } = input;
  if (Date.parse(modified) > Date.now() + 300000)
    throw new ValidationError("Progress timestamp is in the future");
  const base = new URL(path + "/", "https://opds.invalid");
  const href = URL.parse(locator.href, base);
  if (
    !href ||
    !["https:", "http:"].includes(href.protocol) ||
    href.username ||
    href.password ||
    (base.hostname !== "opds.invalid" && href.origin !== base.origin)
  )
    throw new ValidationError("Invalid locator URL");
  const prefix = new URL(path, "https://opds.invalid").pathname + "/pages/";
  const suffix = href.pathname.slice(prefix.length);
  const index = Number(suffix),
    page = pages[index];
  if (
    !href.pathname.startsWith(prefix) ||
    !/^\d+$/.test(suffix) ||
    !page ||
    locator.type !== page.contentType ||
    (locator.locations.position !== undefined &&
      locator.locations.position !== index + 1)
  )
    throw new ValidationError(
      "Locator does not match the selected representation",
    );
  const clientId = "opds:" + input.device.id;
  const completed =
    input.completed ??
    (locator.locations.totalProgression === 1 ||
      (index === pages.length - 1 &&
        locator.locations.totalProgression === undefined));
  return service.setProgress(principal.userId, rep, {
    clientId,
    clientUpdatedAt: modified,
    completed,
    idempotencyKey: [
      clientId,
      rep,
      modified,
      index,
      completed,
      locator.locations.progression ?? 0,
    ].join(":"),
    locator: {
      type: "page",
      href: "page:" + (page.pageIndex + 1),
      pageIndex: page.pageIndex,
      resourceFingerprint: page.resourceFingerprint,
      contentRevision: page.contentRevision,
      pageLabel: String(index + 1),
      position: index + 1,
      progression: locator.locations.progression ?? 0,
      totalProgression: completed ? 1 : (index + 1) / pages.length,
    },
  });
}

export function genericProgressionDocument(
  progress: ReadingProgressPublic,
  _path: string,
) {
  return {
    modified: progress.clientUpdatedAt ?? progress.updatedAt,
    device: {
      id: progress.lastClientId?.startsWith("opds:")
        ? progress.lastClientId.slice(5)
        : "feylore",
      name: "Feylore",
    },
    completed: !!progress.completedAt,
    locator: {
      type:
        progress.locator.type === "pdf-page"
          ? "application/pdf"
          : "application/xhtml+xml",
      href: progress.locator.href ?? "#",
      locations: {
        ...(progress.locator.pageIndex !== undefined
          ? { position: progress.locator.pageIndex + 1 }
          : {}),
        progression: progress.locator.progression ?? 0,
        totalProgression: progress.totalProgression ?? 0,
      },
    },
  };
}

export async function writeGenericProgress(
  service: ReadingProgressService,
  principal: Principal,
  rep: string,
  body: unknown,
) {
  const input = document.parse(body);
  const { locator, modified } = input;
  if (Date.parse(modified) > Date.now() + 300000)
    throw new ValidationError("Progress timestamp is in the future");
  const clientId = "opds:" + input.device.id;
  const completed = input.completed ?? locator.locations.totalProgression === 1;
  const pageIndex =
    locator.locations.position !== undefined
      ? Math.max(0, locator.locations.position - 1)
      : undefined;
  return service.setProgress(principal.userId, rep, {
    clientId,
    clientUpdatedAt: modified,
    completed,
    idempotencyKey: [
      clientId,
      rep,
      modified,
      locator.href,
      completed,
      locator.locations.totalProgression ?? 0,
    ].join(":"),
    locator: {
      type: locator.type === "application/pdf" ? "pdf-page" : "epub-cfi",
      href: locator.href,
      ...(pageIndex !== undefined ? { pageIndex } : {}),
      progression: locator.locations.progression ?? 0,
      totalProgression: locator.locations.totalProgression ?? 0,
    },
  });
}
