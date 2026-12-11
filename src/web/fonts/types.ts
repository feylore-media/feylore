import type {
  FontFamilyResponse,
  FontFaceResponse,
  FontFamilyGroup,
  FontCategory,
} from "@shared/fonts";

/** Minimal descriptor cached in localStorage for instant font application. */
export interface CachedFontDescriptor {
  familyId: string;
  cssFamily: string;
  category: FontCategory;
  group: FontFamilyGroup;
  faces: Array<{
    url: string;
    format: string;
    weightMin: number;
    weightMax: number;
    style: string;
  }>;
  /** ISO timestamp when this descriptor was cached. */
  cachedAt: string;
  /** User ID this descriptor belongs to (cleared on logout/switch). */
  userId: string;
}

/** Grouped font list for the picker UI. */
export interface FontPickerGroup {
  group: FontFamilyGroup;
  label: string;
  families: FontFamilyResponse[];
}

/** Font selection result from the picker. */
export interface FontSelection {
  familyId: string | null;
  cssFamily: string | null;
  displayLabel: string | null;
}

export type { FontFamilyResponse, FontFaceResponse };
