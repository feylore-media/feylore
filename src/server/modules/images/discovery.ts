import { ValidationError } from "../../../shared/errors.js";
import type {
  ImageDiscoveryCandidate,
  ImageDiscoveryPurpose,
  ImageDiscoveryResponse,
} from "../../../shared/image-discovery.js";
import {
  enforceResponseMaxBytes,
  pinnedFetch,
  resolveSafeUrl,
  SsrfValidationError,
} from "../../security/ssrf.js";
import {
  MAX_SHELF_ARTWORK_BYTES,
  validateShelfArtwork,
  type ValidShelfArtwork,
} from "../shelves/artwork-validation.js";

export interface ImageDiscoveryProvider {
  readonly id: string;
  readonly name: string;
  search(query: string, limit: number): Promise<ImageDiscoveryCandidate[]>;
}

const IMAGE_FETCH_TIMEOUT_MS = 10_000;
const SEARCH_TIMEOUT_MS = 8_000;
const MAX_SEARCH_RESPONSE_BYTES = 512 * 1024;
const USER_AGENT = "Feylore/0.1 (Personal Media Library; Image Discovery)";

export function buildImageQuerySuggestions(
  baseQuery: string,
  purpose: ImageDiscoveryPurpose,
): string[] {
  const clean = baseQuery.trim();
  if (!clean) return [];
  switch (purpose) {
    case "universe_map":
      return [
        `${clean} world map`,
        `${clean} map`,
        `${clean} official map`,
        `${clean} atlas`,
      ];
    case "universe_hero":
      return [
        `${clean} landscape artwork`,
        `${clean} banner`,
        `${clean} scenery`,
      ];
    case "universe_emblem":
      return [`${clean} emblem`, `${clean} crest`, `${clean} logo`];
    case "shelf_artwork":
      return [`${clean} illustration`, `${clean} cover art`, `${clean} theme`];
    case "cover":
      return [`${clean} cover`, `${clean} poster`];
    default:
      return [clean];
  }
}

function stripHtml(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = value
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.slice(0, 380) : null;
}

class WikimediaCommonsImageProvider implements ImageDiscoveryProvider {
  readonly id = "wikimedia_commons";
  readonly name = "Wikimedia Commons";

  async search(
    query: string,
    limit: number,
  ): Promise<ImageDiscoveryCandidate[]> {
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      generator: "search",
      gsrnamespace: "6",
      gsrsearch: `${query} filetype:bitmap`,
      gsrlimit: String(Math.min(Math.max(limit, 1), 24)),
      prop: "imageinfo",
      iiprop: "url|size|mime|extmetadata",
      iiurlwidth: "640",
    });
    const url = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
    const resolved = await resolveSafeUrl(url);
    const response = await pinnedFetch(
      resolved.url,
      resolved.resolvedAddresses,
      {
        headers: {
          accept: "application/json",
          "user-agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      },
    );
    if (!response.ok) {
      throw new Error(`Wikimedia Commons returned HTTP ${response.status}`);
    }
    const capped = enforceResponseMaxBytes(
      response,
      MAX_SEARCH_RESPONSE_BYTES,
      () => new ValidationError("Image search response exceeded size limit"),
    );
    const raw = Buffer.from(await capped.arrayBuffer());
    const parsed = JSON.parse(raw.toString("utf8")) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            title?: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              descriptionurl?: string;
              width?: number;
              height?: number;
              mime?: string;
              extmetadata?: {
                Artist?: { value?: string };
                Credit?: { value?: string };
                LicenseShortName?: { value?: string };
              };
            }>;
          }
        >;
      };
    };

    const pages = Object.values(parsed.query?.pages ?? {});
    const allowedMimes = new Set(["image/jpeg", "image/png", "image/webp"]);
    const candidates: ImageDiscoveryCandidate[] = [];
    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info?.url || !info.mime || !allowedMimes.has(info.mime)) continue;
      const artist = stripHtml(info.extmetadata?.Artist?.value);
      const credit = stripHtml(info.extmetadata?.Credit?.value);
      const license = stripHtml(info.extmetadata?.LicenseShortName?.value);
      const attributionParts = [artist ?? credit, license].filter(Boolean);
      candidates.push({
        id: `wikimedia:${page.pageid ?? candidates.length}`,
        provider: this.id,
        title: (page.title ?? "Untitled").replace(/^File:/i, ""),
        imageUrl: info.url,
        thumbnailUrl: info.thumburl ?? info.url,
        sourceUrl: info.descriptionurl ?? info.url,
        width: typeof info.width === "number" ? info.width : null,
        height: typeof info.height === "number" ? info.height : null,
        mimeType: info.mime,
        attribution: attributionParts.length
          ? attributionParts.join(" · ")
          : "Wikimedia Commons",
        license,
      });
    }
    return candidates.slice(0, limit);
  }
}

function detectImageMime(data: Buffer): string | null {
  if (
    data.length >= 24 &&
    data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    return "image/png";
  }
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
    return "image/jpeg";
  }
  if (
    data.length >= 16 &&
    data.toString("ascii", 0, 4) === "RIFF" &&
    data.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export class ImageDiscoveryService {
  private readonly providers = new Map<string, ImageDiscoveryProvider>();

  constructor(customProviders?: ImageDiscoveryProvider[]) {
    const initial = customProviders ?? [new WikimediaCommonsImageProvider()];
    for (const provider of initial) {
      this.providers.set(provider.id, provider);
    }
  }

  listProviders(): Array<{ id: string; name: string }> {
    return [...this.providers.values()].map((p) => ({
      id: p.id,
      name: p.name,
    }));
  }

  async search(input: {
    q: string;
    purpose: ImageDiscoveryPurpose;
    provider?: string;
    limit: number;
  }): Promise<ImageDiscoveryResponse> {
    const suggestions = buildImageQuerySuggestions(input.q, input.purpose);
    const providers = this.listProviders();
    const targetProvider = input.provider
      ? this.providers.get(input.provider)
      : this.providers.values().next().value;
    if (!targetProvider) {
      throw new ValidationError("Unknown image discovery provider");
    }

    try {
      const results = await targetProvider.search(input.q, input.limit);
      return {
        query: input.q,
        suggestions,
        providers,
        results,
      };
    } catch (error) {
      return {
        query: input.q,
        suggestions,
        providers,
        results: [],
        warning:
          error instanceof Error
            ? `Image discovery provider unavailable: ${error.message}`
            : "Image discovery provider unavailable",
      };
    }
  }

  /**
   * Downloads an explicitly user-approved remote image URL with SSRF protection,
   * byte limits, magic-byte validation, and dimension/pixel caps.
   */
  async downloadApprovedImage(
    imageUrl: string,
    options?: { allowPrivate?: boolean; allowHttp?: boolean },
  ): Promise<{ buffer: Buffer; validated: ValidShelfArtwork }> {
    let response: Awaited<ReturnType<typeof pinnedFetch>>;
    try {
      const resolved = await resolveSafeUrl(imageUrl, {
        allowPrivate: options?.allowPrivate ?? false,
        allowHttp: options?.allowHttp ?? false,
      });
      response = await pinnedFetch(resolved.url, resolved.resolvedAddresses, {
        headers: {
          accept: "image/jpeg,image/png,image/webp,*/*;q=0.1",
          "user-agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof SsrfValidationError) {
        throw new ValidationError(`Blocked image URL: ${error.message}`);
      }
      throw new ValidationError(
        error instanceof Error
          ? `Could not fetch image URL: ${error.message}`
          : "Could not fetch image URL",
      );
    }

    if (!response.ok) {
      throw new ValidationError(
        `Remote image server returned HTTP ${response.status}`,
      );
    }

    let buffer: Buffer;
    try {
      const capped = enforceResponseMaxBytes(
        response,
        MAX_SHELF_ARTWORK_BYTES,
        () => new ValidationError("Remote image exceeds the 10 MB size limit"),
      );
      buffer = Buffer.from(await capped.arrayBuffer());
    } catch (error) {
      throw new ValidationError(
        error instanceof Error
          ? error.message
          : "Remote image exceeds size limit",
      );
    }

    const detectedMime = detectImageMime(buffer);
    if (!detectedMime) {
      throw new ValidationError(
        "Remote URL did not return a valid JPEG, PNG, or WebP image",
      );
    }

    const validated = validateShelfArtwork(buffer, detectedMime);
    return { buffer, validated };
  }
}
