import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  UniverseCardAspect,
  UniverseOverviewResponse,
  UniverseOverviewSectionConfig,
  UniversePlaylistRef,
  UniverseSectionStyle,
  UniverseTab,
} from "@shared/universes";
import { api } from "../../app/api";
import { Button, Checkbox, Input, Select } from "../primitives";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  FormField,
  FormSection,
  Tag,
} from "../ui";
import { ImageDiscoveryModal } from "./ImageDiscoveryModal";
import styles from "./universes.module.css";

interface UniverseManagementPanelProps {
  open: boolean;
  overview: UniverseOverviewResponse;
  onClose: () => void;
  onUpdated: () => Promise<void> | void;
  onConvertedToShelf?: () => void;
}

const ACCENT_PRESETS = [
  "#73988D",
  "#E11D48",
  "#2563EB",
  "#D97706",
  "#7C3AED",
  "#059669",
  "#DB2777",
  "#0891B2",
];

export function UniverseManagementPanel({
  open,
  overview,
  onClose,
  onUpdated,
  onConvertedToShelf,
}: UniverseManagementPanelProps) {
  const { t } = useTranslation("universes");
  const { shelf, profile } = overview;

  const [tagline, setTagline] = useState(profile.tagline ?? "");
  const [accentColor, setAccentColor] = useState(profile.accentColor ?? "");
  const [heroStyle, setHeroStyle] = useState<"cinematic" | "compact">(
    profile.overviewConfig.heroStyle,
  );
  const [defaultTab, setDefaultTab] = useState<UniverseTab>(profile.defaultTab);
  const [defaultOrderId, setDefaultOrderId] = useState(
    profile.defaultOrderId ?? "",
  );
  const [tabs, setTabs] = useState(profile.navigationConfig.tabs);
  const [sections, setSections] = useState<UniverseOverviewSectionConfig[]>(
    profile.overviewConfig.sections,
  );
  const [playlists, setPlaylists] = useState<UniversePlaylistRef[]>(
    profile.featuredPlaylists,
  );
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [newPlaylistUrl, setNewPlaylistUrl] = useState("");
  const [newPlaylistDesc, setNewPlaylistDesc] = useState("");
  const [imageSlot, setImageSlot] = useState<"hero" | "emblem" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function saveProfile() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/universes/${shelf.id}/profile`, {
        method: "PATCH",
        body: JSON.stringify({
          tagline: tagline.trim() || null,
          accentColor: accentColor.trim() || null,
          defaultTab,
          defaultOrderId: defaultOrderId || null,
          navigationConfig: { tabs },
          overviewConfig: { heroStyle, sections },
          featuredPlaylists: playlists,
        }),
      });
      await onUpdated();
      setNotice(t("management.saved"));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function uploadAsset(slot: "hero" | "emblem", file: File) {
    const body = new FormData();
    body.append("file", file);
    const res = await fetch(`/api/v1/universes/${shelf.id}/${slot}`, {
      method: "POST",
      credentials: "include",
      body,
    });
    if (!res.ok) {
      throw new Error(`Upload failed (${res.status})`);
    }
    await onUpdated();
  }

  async function importAsset(
    slot: "hero" | "emblem",
    payload: {
      imageUrl: string;
      sourceUrl?: string | null;
      attribution?: string | null;
    },
  ) {
    await api(`/universes/${shelf.id}/${slot}/import`, {
      method: "POST",
      body: JSON.stringify({ ...payload, approved: true }),
    });
    await onUpdated();
  }

  async function clearAsset(slot: "hero" | "emblem") {
    setBusy(true);
    setError("");
    try {
      await api(`/universes/${shelf.id}/${slot}`, { method: "DELETE" });
      await onUpdated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not remove");
    } finally {
      setBusy(false);
    }
  }

  async function convertToStandardShelf() {
    setBusy(true);
    setError("");
    try {
      await api(`/shelves/${shelf.id}`, {
        method: "PATCH",
        body: JSON.stringify({ kind: "basic" }),
      });
      onClose();
      onConvertedToShelf?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not convert");
    } finally {
      setBusy(false);
    }
  }

  function moveSection(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= sections.length) return;
    const next = [...sections];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setSections(next);
  }

  function addExternalPlaylist() {
    if (!newPlaylistName.trim() || !newPlaylistUrl.trim()) return;
    setPlaylists((curr) => [
      ...curr,
      {
        kind: "external",
        name: newPlaylistName.trim(),
        url: newPlaylistUrl.trim(),
        description: newPlaylistDesc.trim() || undefined,
      },
    ]);
    setNewPlaylistName("");
    setNewPlaylistUrl("");
    setNewPlaylistDesc("");
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>{t("management.title")}</DialogTitle>
          </DialogHeader>
          <div className={styles.panelCard}>
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}

            <FormSection title={t("management.generalSection")}>
              <FormField label={t("management.taglineLabel")}>
                <Input
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                  placeholder="Explore the interconnected world..."
                />
              </FormField>

              <div className={styles.formRow}>
                <FormField label={t("management.accentLabel")}>
                  <Input
                    value={accentColor}
                    onChange={(e) => setAccentColor(e.target.value)}
                    placeholder="#73988D"
                  />
                </FormField>
                <div className={styles.heroMetaRow}>
                  {ACCENT_PRESETS.map((hex) => (
                    <Button
                      key={hex}
                      type="button"
                      size="sm"
                      aria-label={`Accent ${hex}`}
                      onClick={() => setAccentColor(hex)}
                      style={{
                        borderColor: accentColor === hex ? hex : undefined,
                      }}
                    >
                      <span
                        style={{
                          display: "inline-block",
                          width: 12,
                          height: 12,
                          borderRadius: 999,
                          background: hex,
                        }}
                      />
                    </Button>
                  ))}
                  {accentColor && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setAccentColor("")}
                    >
                      Reset
                    </Button>
                  )}
                </div>
              </div>

              <FormField label={t("management.heroStyleLabel")}>
                <Select
                  value={heroStyle}
                  onChange={(e) =>
                    setHeroStyle(e.target.value as "cinematic" | "compact")
                  }
                >
                  <option value="cinematic">
                    {t("management.heroCinematic")}
                  </option>
                  <option value="compact">{t("management.heroCompact")}</option>
                </Select>
              </FormField>

              <div className={styles.formRow}>
                <div>
                  <strong>{t("management.heroArtwork")}</strong>
                  <div className={styles.heroActions}>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setImageSlot("hero")}
                    >
                      {t("management.chooseArtwork")}
                    </Button>
                    {profile.heroFileId && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => void clearAsset("hero")}
                      >
                        {t("management.clearArtwork")}
                      </Button>
                    )}
                  </div>
                </div>
                <div>
                  <strong>{t("management.emblemArtwork")}</strong>
                  <div className={styles.heroActions}>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setImageSlot("emblem")}
                    >
                      {t("management.chooseArtwork")}
                    </Button>
                    {profile.emblemFileId && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => void clearAsset("emblem")}
                      >
                        {t("management.clearArtwork")}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </FormSection>

            <FormSection title={t("management.navigationSection")}>
              <div className={styles.formRow}>
                <FormField label={t("management.defaultTabLabel")}>
                  <Select
                    value={defaultTab}
                    onChange={(e) =>
                      setDefaultTab(e.target.value as UniverseTab)
                    }
                  >
                    {tabs.map((item) => (
                      <option key={item.tab} value={item.tab}>
                        {t(`tabs.${item.tab}`)}
                      </option>
                    ))}
                  </Select>
                </FormField>
                {overview.recommendedOrders.length > 0 && (
                  <FormField label="Default Order">
                    <Select
                      value={defaultOrderId}
                      onChange={(e) => setDefaultOrderId(e.target.value)}
                    >
                      <option value="">Automatic</option>
                      {overview.recommendedOrders.map((order) => (
                        <option key={order.id} value={order.id}>
                          {order.name}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                )}
              </div>

              <div className={styles.sectionConfigList}>
                {tabs.map((item, idx) => (
                  <div key={item.tab} className={styles.sectionConfigItem}>
                    <strong>{t(`tabs.${item.tab}`)}</strong>
                    <Select
                      aria-label={`${item.tab} visibility`}
                      value={item.visibility}
                      onChange={(e) => {
                        const next = [...tabs];
                        next[idx] = {
                          ...item,
                          visibility: e.target.value as
                            "auto" | "always" | "hidden",
                        };
                        setTabs(next);
                      }}
                    >
                      <option value="auto">Auto (hide when empty)</option>
                      <option value="always">Always show</option>
                      <option value="hidden">Hidden</option>
                    </Select>
                  </div>
                ))}
              </div>
            </FormSection>

            <FormSection title={t("management.sectionsOrder")}>
              <div className={styles.sectionConfigList}>
                {sections.map((section, idx) => (
                  <div key={section.id} className={styles.sectionConfigItem}>
                    <Checkbox
                      isSelected={section.enabled}
                      onChange={(checked) => {
                        const next = [...sections];
                        next[idx] = { ...section, enabled: checked };
                        setSections(next);
                      }}
                    >
                      {section.title || t(`sections.${section.type}`)}
                    </Checkbox>
                    <div className={styles.heroActions}>
                      <Select
                        aria-label={`${section.type} aspect`}
                        value={section.cardAspect}
                        onChange={(e) => {
                          const next = [...sections];
                          next[idx] = {
                            ...section,
                            cardAspect: e.target.value as UniverseCardAspect,
                          };
                          setSections(next);
                        }}
                      >
                        <option value="auto">Auto ratio</option>
                        <option value="portrait">Portrait (2:3)</option>
                        <option value="landscape">Landscape (16:9)</option>
                        <option value="square">Square (1:1)</option>
                      </Select>
                      <Select
                        aria-label={`${section.type} style`}
                        value={section.style}
                        onChange={(e) => {
                          const next = [...sections];
                          next[idx] = {
                            ...section,
                            style: e.target.value as UniverseSectionStyle,
                          };
                          setSections(next);
                        }}
                      >
                        <option value="row">Row</option>
                        <option value="grid">Grid</option>
                        <option value="spotlight">Spotlight</option>
                      </Select>
                      <Button
                        type="button"
                        size="sm"
                        disabled={idx === 0}
                        onClick={() => moveSection(idx, -1)}
                      >
                        Up
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={idx === sections.length - 1}
                        onClick={() => moveSection(idx, 1)}
                      >
                        Down
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </FormSection>

            <FormSection title={t("management.playlistsSection")}>
              {playlists.length > 0 && (
                <div className={styles.sectionConfigList}>
                  {playlists.map((pl, idx) => (
                    <div key={idx} className={styles.sectionConfigItem}>
                      <div>
                        <strong>
                          {pl.kind === "external"
                            ? pl.name
                            : pl.label || pl.playlistId}
                        </strong>{" "}
                        <Tag>{pl.kind}</Tag>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() =>
                          setPlaylists((curr) =>
                            curr.filter((_, i) => i !== idx),
                          )
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <div className={styles.formRow}>
                <FormField label="Soundtrack name">
                  <Input
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    placeholder="Reading in Erilea"
                  />
                </FormField>
                <FormField label="HTTPS URL">
                  <Input
                    type="url"
                    value={newPlaylistUrl}
                    onChange={(e) => setNewPlaylistUrl(e.target.value)}
                    placeholder="https://..."
                  />
                </FormField>
                <FormField label="Description">
                  <Input
                    value={newPlaylistDesc}
                    onChange={(e) => setNewPlaylistDesc(e.target.value)}
                    placeholder="Atmosphere playlist"
                  />
                </FormField>
                <Button
                  type="button"
                  size="sm"
                  disabled={!newPlaylistName.trim() || !newPlaylistUrl.trim()}
                  onClick={addExternalPlaylist}
                >
                  {t("management.addExternalPlaylist")}
                </Button>
              </div>
            </FormSection>

            <div className={styles.heroTopRow}>
              <div className={styles.heroActions}>
                <Button
                  type="button"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void saveProfile()}
                >
                  {t("management.saveChanges")}
                </Button>
                <Link to={`/shelves/${shelf.id}/edit`}>
                  <Button type="button">{t("editShelfRules")}</Button>
                </Link>
              </div>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void convertToStandardShelf()}
              >
                {t("convertToShelf")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {imageSlot && (
        <ImageDiscoveryModal
          open={true}
          onClose={() => setImageSlot(null)}
          defaultQuery={shelf.name}
          purpose={imageSlot === "hero" ? "universe_hero" : "universe_emblem"}
          onApproveRemote={(payload) => importAsset(imageSlot, payload)}
          onUploadFile={(file) => uploadAsset(imageSlot, file)}
        />
      )}
    </>
  );
}
