import fs from "node:fs/promises";
import { resolveObjectURL } from "node:buffer";
import { inflateSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { DOMParser } from "linkedom";
import { Epub } from "@storyteller/epub";
import { makeFB2 } from "./fb2.js";
import { isMOBI, MOBI } from "./mobi.js";

const XHTML = "http://www.w3.org/1999/xhtml";
const EPUB = "http://www.idpf.org/2007/ops";
type TocItem = { label: string; href: string; subitems?: TocItem[] | null };
type DomElement = {
  id: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
};
type XmlNode = {
  nodeType: number;
  nodeName: string;
  nodeValue?: string;
  attributes?: Iterable<{ name: string; value: string }>;
  childNodes?: Iterable<XmlNode>;
};
type DomDocument = {
  querySelectorAll(selector: string): Iterable<DomElement>;
  head?: XmlNode;
  body?: XmlNode;
  documentElement?: XmlNode;
};
type Section = { load(): Promise<string> | string; linear?: string };
type Book = {
  sections: Section[];
  toc?: TocItem[];
  metadata: {
    title?: string;
    identifier?: string;
    language?: string;
    author?: Array<{ name: string } | string>;
    subject?: string[];
  };
  getCover?(): Promise<Blob | null> | Blob | null;
  resolveHref(
    href: string,
  ):
    | Promise<
        | { index: number; anchor?: (doc: DomDocument) => DomElement | null }
        | undefined
      >
    | { index: number; anchor?: (doc: DomDocument) => DomElement | null }
    | undefined;
  destroy?(): void;
};
export type PublicationExport = {
  metadata: Book["metadata"];
  chapters: Array<{ href: string; document: DomDocument; linear: boolean }>;
  navigation: Array<{
    label: string;
    href: string;
    children?: PublicationExport["navigation"];
  }>;
  resources: Array<{ href: string; mediaType: string; bytes: Uint8Array }>;
  cover?: { href: string; bytes: Uint8Array };
};

// Foliate's browser parser uses these DOM entry points. Keep the bridge inside
// the converter process so no DOM globals leak into the server or workers.
function installDom() {
  const parser = new DOMParser();
  const create = (namespace: string, name: string) =>
    parser.parseFromString(`<${name} xmlns="${namespace}"/>`, "text/xml");
  const document = parser.parseFromString(
    "<html><head></head><body></body></html>",
    "text/html",
  );
  Object.defineProperty(document, "implementation", {
    value: { createDocument: create },
  });
  Object.assign(globalThis, {
    DOMParser: class {
      private parser = new DOMParser();
      parseFromString(
        source: string,
        mime: "text/html" | "text/xml" | "image/svg+xml",
      ) {
        const parsed = this.parser.parseFromString(source, mime);
        if (mime !== "text/html")
          for (const element of parsed.querySelectorAll("*")) {
            const original = element.getAttributeNS.bind(element);
            element.getAttributeNS = (
              namespace: string | null,
              local: string,
            ) =>
              original(namespace, local) ??
              (namespace === "http://www.w3.org/1999/xlink"
                ? element.getAttribute(`l:${local}`)
                : null);
          }
        return parsed;
      }
    },
    XMLSerializer: class {
      serializeToString(node: { toString(): string }) {
        return node.toString();
      }
    },
    document,
    CSS: {
      escape: (value: string) =>
        value.replace(
          /[^a-zA-Z0-9_-]/g,
          (character) => `\\${character.codePointAt(0)!.toString(16)} `,
        ),
    },
  });
}

function resource(
  url: string,
): Promise<{ mediaType: string; bytes: Uint8Array }> {
  if (url.startsWith("data:")) {
    const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
    if (!match) throw new Error("conversion_invalid_resource");
    const bytes = match[2]
      ? Buffer.from(match[3]!, "base64")
      : Buffer.from(decodeURIComponent(match[3]!));
    return Promise.resolve({
      mediaType: match[1] ?? "application/octet-stream",
      bytes,
    });
  }
  const blob = resolveObjectURL(url);
  if (!blob) throw new Error("conversion_unresolved_resource");
  return blob.arrayBuffer().then((buffer) => ({
    mediaType: blob.type || "application/octet-stream",
    bytes: new Uint8Array(buffer),
  }));
}

function mediaType(bytes: Uint8Array, suggested: string): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  if (
    bytes[0] === 0x77 &&
    bytes[1] === 0x4f &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x32
  )
    return "font/woff2";
  if (bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46)
    return "font/woff";
  if (bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00)
    return "font/ttf";
  if (bytes[0] === 0x4f && bytes[1] === 0x54 && bytes[2] === 0x54)
    return "font/otf";
  if (
    [
      "text/css",
      "image/svg+xml",
      "font/woff2",
      "application/vnd.ms-opentype",
    ].includes(suggested)
  )
    return suggested;
  const start = Buffer.from(bytes.subarray(0, 512))
    .toString("utf8")
    .trimStart();
  if (/^(?:<\?xml[^>]*>\s*)?<svg\b/i.test(start)) return "image/svg+xml";
  if (/^[.@#a-z*:[\w\s.,>+~-]*\{/i.test(start)) return "text/css";
  throw new Error("conversion_unsupported_resource");
}

function extension(type: string) {
  return (
    {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/gif": "gif",
      "image/svg+xml": "svg",
      "font/ttf": "ttf",
      "font/otf": "otf",
      "font/woff": "woff",
      "font/woff2": "woff2",
      "application/vnd.ms-opentype": "otf",
      "text/css": "css",
    } as Record<string, string>
  )[type];
}

function escapeXml(value: unknown) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const emptyElements = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "wbr",
]);
function serializeXml(node: XmlNode): string {
  if (node.nodeType === 3) return escapeXml(node.nodeValue ?? "");
  if (node.nodeType === 8) return "";
  if (node.nodeType !== 1)
    return Array.from(node.childNodes ?? [], serializeXml).join("");
  const name = node.nodeName.toLowerCase();
  if (
    [
      "script",
      "iframe",
      "object",
      "guide",
      "reference",
      "mbp:pagebreak",
    ].includes(name)
  )
    return "";
  if (name === "body")
    return `<section class="notesBodyType">${Array.from(node.childNodes ?? [], serializeXml).join("")}</section>`;
  if (
    name === "link" &&
    !Array.from(node.attributes ?? []).some(
      (a) => a.name === "rel" && a.value === "stylesheet",
    )
  )
    return "";
  const outputName =
    name === "font"
      ? "span"
      : name === "center"
        ? "div"
        : name === "tt"
          ? "code"
          : name;
  const sourceAttributes = Array.from(node.attributes ?? []);
  const style = [sourceAttributes.find((a) => a.name === "style")?.value];
  const align = sourceAttributes.find((a) => a.name === "align")?.value;
  if (align && /^(left|right|center|justify)$/.test(align))
    style.push(`text-align:${align}`);
  const face = sourceAttributes.find((a) => a.name === "face")?.value;
  if (face) style.push(`font-family:${face.replace(/[;{}]/g, "")}`);
  const color = sourceAttributes.find((a) => a.name === "color")?.value;
  if (color && /^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(color))
    style.push(`color:${color}`);
  const attributes =
    sourceAttributes
      .filter(({ name }) =>
        /^(id|class|href|src|alt|title|lang|dir|role|type|rel|poster|colspan|rowspan|charset|content|name|http-equiv|epub:type|xml:lang|xmlns(?::\w+)?|aria-[\w-]+|data-[\w-]+)$/i.test(
          name,
        ),
      )
      .map(({ name, value }) => ` ${name}="${escapeXml(value)}"`)
      .join("") +
    (style.filter(Boolean).length
      ? ` style="${escapeXml(style.filter(Boolean).join(";"))}"`
      : "");
  const children = Array.from(node.childNodes ?? [], serializeXml).join("");
  return emptyElements.has(outputName) && !children
    ? `<${outputName}${attributes}/>`
    : `<${outputName}${attributes}>${children}</${outputName}>`;
}

async function exportBook(book: Book): Promise<PublicationExport> {
  if (!book.sections.length || book.sections.length > 1000)
    throw new Error("conversion_section_limit");
  const chapters: PublicationExport["chapters"] = [];
  const resources: PublicationExport["resources"] = [];
  const resourcePaths = new Map<string, string>();
  let resourceBytes = 0;
  const addResource = async (url: string): Promise<string> => {
    if (resourcePaths.has(url)) return resourcePaths.get(url)!;
    if (resources.length >= 1000) throw new Error("conversion_resource_limit");
    const loaded = await resource(url);
    const type = mediaType(loaded.bytes, loaded.mediaType);
    resourceBytes += loaded.bytes.length;
    if (resourceBytes > 512 * 1024 * 1024)
      throw new Error("conversion_resource_limit");
    const href = `assets/resource-${resources.length + 1}.${extension(type)}`;
    resourcePaths.set(url, href);
    const asset = { href, mediaType: type, bytes: loaded.bytes };
    resources.push(asset);
    if (type === "text/css") {
      let css = Buffer.from(loaded.bytes).toString("utf8");
      for (const match of [...css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)]) {
        const target = match[2]?.trim() ?? "";
        if (target.startsWith("blob:") || target.startsWith("data:")) {
          const linked = await addResource(target);
          css = css.replace(
            match[0],
            `url("${linked.slice("assets/".length)}")`,
          );
        } else if (/^(?:https?:|file:|kindle:|\/)/i.test(target)) {
          throw new Error("conversion_external_resource_or_link");
        }
      }
      asset.bytes = Buffer.from(css);
    }
    return href;
  };
  for (const [index, section] of book.sections.entries()) {
    if (!section.load) continue;
    const url = await section.load();
    const { bytes } = await resource(url);
    if (bytes.length > 64 * 1024 * 1024)
      throw new Error("conversion_section_limit");
    const raw = Buffer.from(bytes).toString("utf8");
    const source = /<html[\s>]/i.test(raw)
      ? raw
      : `<html><head></head><body>${raw.replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, "")}</body></html>`;
    const doc = new DOMParser().parseFromString(
      source,
      "text/html",
    ) as unknown as DomDocument;
    const href = `chapter-${index + 1}.xhtml`;
    chapters.push({ href, document: doc, linear: section.linear !== "no" });
  }
  if (!chapters.length) throw new Error("conversion_empty_publication");
  const chapterHref = (index: number) => chapters[index]?.href;
  const resolveLink = async (href: string) => {
    const resolved = await book.resolveHref(href);
    if (!resolved || !chapterHref(resolved.index))
      throw new Error("conversion_unresolved_reference");
    const doc = chapters[resolved.index]!.document;
    const anchor = resolved.anchor?.(doc);
    if (resolved.anchor && !anchor && !/^\d+$/.test(href))
      throw new Error("conversion_unresolved_reference");
    if (anchor && !anchor.getAttribute("id"))
      anchor.setAttribute("id", `conversion-anchor-${randomUUID()}`);
    return (
      chapterHref(resolved.index)! +
      (anchor?.getAttribute("id")
        ? `#${encodeURIComponent(anchor.getAttribute("id")!)}`
        : "")
    );
  };
  for (const chapter of chapters) {
    for (const element of chapter.document.querySelectorAll(
      "[src], [href], [poster]",
    )) {
      for (const attribute of ["src", "href", "poster"] as const) {
        const value = element.getAttribute(attribute);
        if (!value) continue;
        if (value.startsWith("blob:") || value.startsWith("data:")) {
          element.setAttribute(attribute, await addResource(value));
        } else if (
          attribute === "href" &&
          (value.startsWith("#") ||
            value.startsWith("filepos:") ||
            value.startsWith("kindle:pos:"))
        ) {
          element.setAttribute(attribute, await resolveLink(value));
        } else if (attribute === "href" && /^https?:/i.test(value)) {
          continue;
        } else if (
          /^(?:https?:|file:|kindle:|javascript:|\\|\/)/i.test(value)
        ) {
          throw new Error("conversion_external_resource_or_link");
        }
      }
    }
  }
  const navigation = async (
    items: TocItem[],
  ): Promise<PublicationExport["navigation"]> => {
    const result: PublicationExport["navigation"] = [];
    for (const item of items) {
      result.push({
        label: item.label || "Untitled section",
        href: await resolveLink(item.href),
        children: item.subitems?.length
          ? await navigation(item.subitems)
          : undefined,
      });
    }
    return result;
  };
  const coverBlob = await book.getCover?.();
  const coverBytes = coverBlob
    ? new Uint8Array(await coverBlob.arrayBuffer())
    : undefined;
  const coverType = coverBytes?.length
    ? mediaType(coverBytes, coverBlob?.type || "application/octet-stream")
    : undefined;
  return {
    metadata: book.metadata,
    chapters,
    resources,
    navigation: book.toc?.length
      ? await navigation(book.toc)
      : chapters.map((chapter, index) => ({
          label: `Section ${index + 1}`,
          href: chapter.href,
        })),
    cover:
      coverBytes && coverType
        ? { href: `assets/cover.${extension(coverType)}`, bytes: coverBytes }
        : undefined,
  };
}

function navItems(items: PublicationExport["navigation"]): string {
  return `<ol>${items.map((item) => `<li><a href="${escapeXml(item.href)}">${escapeXml(item.label)}</a>${item.children?.length ? navItems(item.children) : ""}</li>`).join("")}</ol>`;
}

export async function convertFoliate(
  source: string,
  output: string,
  format: "fb2" | "mobi" | "azw" | "azw3",
) {
  installDom();
  const bytes = await fs.readFile(source);
  let book: Book;
  if (format === "fb2") book = (await makeFB2(new Blob([bytes]))) as Book;
  else {
    const blob = new Blob([bytes]);
    if (!(await isMOBI(blob)))
      throw new Error("conversion_unsupported_content");
    const parser = new MOBI({
      unzlib: (data: Uint8Array) => inflateSync(data),
    });
    book = (await parser.open(blob)) as unknown as Book;
    if (
      (parser as unknown as { headers: { palmdoc: { encryption: number } } })
        .headers.palmdoc.encryption !== 0
    )
      throw new Error("conversion_drm_unsupported");
  }
  try {
    const publication = await exportBook(book);
    const metadata = publication.metadata;
    const epub = await Epub.create(output, {
      title: metadata.title || "Untitled publication",
      language: new Intl.Locale(metadata.language || "und"),
      identifier: metadata.identifier || `urn:uuid:${randomUUID()}`,
      creators: metadata.author
        ?.map((entry) => ({
          name: typeof entry === "string" ? entry : entry.name,
        }))
        .filter((entry) => entry.name),
      subjects: metadata.subject,
    });
    try {
      for (const [index, chapter] of publication.chapters.entries()) {
        const body = chapter.document.body
          ? Array.from(
              chapter.document.body.childNodes ?? [],
              serializeXml,
            ).join("")
          : serializeXml(chapter.document.documentElement!);
        const head = chapter.document.head
          ? Array.from(chapter.document.head.childNodes ?? [])
              .filter((node) => node.nodeName.toLowerCase() !== "title")
              .map(serializeXml)
              .join("")
          : "";
        const xml = `<?xml version="1.0" encoding="UTF-8"?><html xmlns="${XHTML}" xmlns:epub="${EPUB}" xml:lang="${escapeXml(metadata.language || "und")}"><head><title>${escapeXml(metadata.title || "Publication")}</title>${head}</head><body>${body}</body></html>`;
        await epub.addManifestItem(
          {
            id: `chapter-${index + 1}`,
            href: chapter.href,
            mediaType: "application/xhtml+xml",
            properties: /<svg\b/.test(xml) ? ["svg"] : undefined,
          },
          xml,
          "utf-8",
        );
        await epub.addSpineItem(`chapter-${index + 1}`, undefined, {
          linear: chapter.linear,
        });
      }
      for (const [index, asset] of publication.resources.entries())
        await epub.addManifestItem(
          {
            id: `asset-${index + 1}`,
            href: asset.href,
            mediaType: asset.mediaType,
          },
          asset.bytes,
        );
      if (publication.cover)
        await epub.setCoverImage(
          publication.cover.href,
          publication.cover.bytes,
        );
      await epub.addManifestItem(
        {
          id: "nav",
          href: "nav.xhtml",
          mediaType: "application/xhtml+xml",
          properties: ["nav"],
        },
        `<?xml version="1.0" encoding="UTF-8"?><html xmlns="${XHTML}" xmlns:epub="${EPUB}"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1>${navItems(publication.navigation)}</nav></body></html>`,
        "utf-8",
      );
      await epub.saveAndClose();
    } finally {
      epub.discardAndClose();
    }
  } finally {
    book.destroy?.();
  }
}
