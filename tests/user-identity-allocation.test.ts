import { describe, it, expect } from "vitest";
import {
  deriveProfileBaseSlug,
  foldDisplayName,
  normalizeDisplayName,
  validateDisplayName,
  userProfilePath,
  userStatsPath,
} from "../src/shared/user-identity.js";
import {
  formatMentionToken,
  parseMentionOccurrences,
} from "../src/shared/mentions.js";

describe("display-name-first identity normalization and slugs", () => {
  it("normalizes NFC Unicode, strips control/bidi chars, and collapses spaces", () => {
    const raw = "  \u202EAlice\u202C   \u0007Smith  ";
    expect(normalizeDisplayName(raw)).toBe("Alice Smith");
    expect(foldDisplayName("  Élodie  ")).toBe("élodie");
  });

  it("validates display name length boundaries", () => {
    expect(validateDisplayName("   ").ok).toBe(false);
    expect(validateDisplayName("A".repeat(65)).ok).toBe(false);
    expect(validateDisplayName("Ada Lovelace")).toEqual({
      ok: true,
      normalized: "Ada Lovelace",
    });
  });

  it("derives deterministic ASCII profile slugs and avoids reserved paths", () => {
    expect(deriveProfileBaseSlug("Élodie Martin")).toBe("elodie-martin");
    expect(deriveProfileBaseSlug("Admin")).toBe("admin-u");
    expect(deriveProfileBaseSlug("Social")).toBe("social-u");
    expect(deriveProfileBaseSlug("日本語")).toBe("member");
  });

  it("builds canonical /u/:handle and stats URLs", () => {
    expect(userProfilePath("elodie-martin")).toBe("/u/elodie-martin");
    expect(userStatsPath("elodie-martin", "books")).toBe(
      "/u/elodie-martin/stats/books",
    );
  });

  it("parses only canonical immutable mention tokens and ignores plain @text", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    const token = formatMentionToken(id);
    const text = `Hello ${token} and @PlainTextUser!`;
    const occ = parseMentionOccurrences(text);
    expect(occ).toHaveLength(1);
    expect(occ[0]?.mentionedUserId).toBe(id);
    expect(occ[0]?.rawHandle).toBe(token);
  });
});
