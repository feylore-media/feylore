import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { api } from "../app/api";
import { loadFontFamily } from "./loadFontFamily";
import type { FontFamilyResponse } from "@shared/fonts";
import type { FontPickerGroup, FontSelection } from "./types";

interface FontPickerProps {
  /** Currently selected font family ID, or null for the default. */
  value: string | null;
  /** Called when the user selects a font or resets to default. */
  onChange: (selection: FontSelection) => void;
  /** Show a "Publisher default" option (reader context). */
  showPublisherOption?: boolean;
  /** Disable the control. */
  disabled?: boolean;
  /** HTML id for the select element. */
  id?: string;
}

function groupFonts(fonts: FontFamilyResponse[]): FontPickerGroup[] {
  const groups: Record<string, FontPickerGroup> = {};
  const order: Array<{ group: string; label: string }> = [
    { group: "personal", label: "My uploads" },
    { group: "built_in", label: "Built-in" },
    { group: "instance", label: "Instance" },
  ];

  for (const { group, label } of order) {
    groups[group] = {
      group: group as FontPickerGroup["group"],
      label,
      families: [],
    };
  }

  for (const font of fonts) {
    const g = groups[font.group];
    if (g) {
      g.families.push(font);
    }
  }

  return order
    .map((o) => groups[o.group]!)
    .filter((g) => g.families.length > 0);
}

/**
 * FontPicker — searchable grouped font family selector.
 *
 * Groups: personal → built_in → instance.
 * Uses IntersectionObserver to lazily load font previews as entries scroll
 * into view.
 */
export function FontPicker({
  value,
  onChange,
  showPublisherOption,
  disabled,
  id,
}: FontPickerProps) {
  const { t } = useTranslation("fonts");
  const [fonts, setFonts] = useState<FontFamilyResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    let active = true;
    void api<{ data: FontFamilyResponse[] }>("/fonts?includeFaces=true")
      .then(({ data }) => {
        if (active) setFonts(data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const previewFont = useCallback(
    (entry: IntersectionObserverEntry) => {
      if (!entry.isIntersecting) return;
      const el = entry.target as HTMLElement;
      const familyId = el.dataset.familyId;
      if (!familyId || el.dataset.loaded === "true") return;
      const font = fonts.find((f) => f.id === familyId);
      if (!font?.faces?.length) return;
      el.dataset.loaded = "true";
      void loadFontFamily(
        font.cssFamily,
        font.faces.map((f) => ({
          url: f.url,
          format: f.format,
          weightMin: f.weightMin,
          weightMax: f.weightMax,
          style: f.style,
        })),
        { credentials: font.group !== "built_in" },
      );
    },
    [fonts],
  );

  useEffect(() => {
    if (!listRef.current || fonts.length === 0) return;

    observerRef.current?.disconnect();
    const observer = new IntersectionObserver(
      (entries) => entries.forEach(previewFont),
      { root: listRef.current, rootMargin: "100px" },
    );
    observerRef.current = observer;

    const items = listRef.current.querySelectorAll("[data-family-id]");
    items.forEach((item) => observer.observe(item));

    return () => observer.disconnect();
  }, [fonts, search, previewFont]);

  const groups = groupFonts(
    search
      ? fonts.filter((f) =>
          f.displayLabel.toLowerCase().includes(search.toLowerCase()),
        )
      : fonts,
  );

  const selectedFont = value ? fonts.find((f) => f.id === value) : null;

  function handleSelect(familyId: string | null) {
    if (!familyId) {
      onChange({ familyId: null, cssFamily: null, displayLabel: null });
      return;
    }
    const font = fonts.find((f) => f.id === familyId);
    if (font) {
      onChange({
        familyId: font.id,
        cssFamily: font.cssFamily,
        displayLabel: font.displayLabel,
      });
    }
  }

  if (loading) {
    return <span>{t("loading", { defaultValue: "Loading fonts…" })}</span>;
  }

  return (
    <div>
      <input
        type="search"
        placeholder={t("searchFonts", { defaultValue: "Search fonts…" })}
        value={search}
        onChange={(e: ChangeEvent<HTMLInputElement>) =>
          setSearch(e.target.value)
        }
        disabled={disabled}
        aria-label={t("searchFonts", { defaultValue: "Search fonts…" })}
        style={{ marginBottom: "0.5rem", width: "100%" }}
      />
      <select
        id={id}
        value={value ?? ""}
        disabled={disabled}
        onChange={(e) => handleSelect(e.target.value || null)}
        style={
          selectedFont
            ? { fontFamily: `"${selectedFont.cssFamily}", system-ui` }
            : undefined
        }
      >
        <option value="">
          {t("defaultFont", { defaultValue: "Default" })}
        </option>
        {showPublisherOption && (
          <option value="__publisher__">
            {t("publisherFont", {
              defaultValue: "Publisher default",
            })}
          </option>
        )}
        {groups.map((group) => (
          <optgroup key={group.group} label={group.label}>
            {group.families.map((font) => (
              <option key={font.id} value={font.id}>
                {font.displayLabel}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <div
        ref={listRef}
        style={{
          maxHeight: "200px",
          overflowY: "auto",
          marginTop: "0.5rem",
          display: search ? "block" : "none",
        }}
        role="listbox"
        aria-label={t("fontList", { defaultValue: "Available fonts" })}
      >
        {groups.map((group) =>
          group.families.map((font) => (
            <div
              key={font.id}
              data-family-id={font.id}
              role="option"
              aria-selected={font.id === value}
              onClick={() => handleSelect(font.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") handleSelect(font.id);
              }}
              tabIndex={0}
              style={{
                padding: "0.25rem 0.5rem",
                cursor: "pointer",
                fontFamily: `"${font.cssFamily}", system-ui`,
                background:
                  font.id === value ? "var(--color-accent-subtle)" : undefined,
              }}
            >
              {font.displayLabel}
            </div>
          )),
        )}
      </div>
    </div>
  );
}
