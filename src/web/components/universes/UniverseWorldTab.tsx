import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ShelfWorkSummary } from "@shared/shelves";
import type {
  UniverseMapPublic,
  UniverseMapType,
  UniverseResourcePublic,
  UniverseResourceType,
} from "@shared/universes";
import { UNIVERSE_MAP_TYPES, UNIVERSE_RESOURCE_TYPES } from "@shared/universes";
import { api } from "../../app/api";
import { Button, Input, Select, TextArea } from "../primitives";
import { FormField, Tag } from "../ui";
import { ImageDiscoveryModal } from "./ImageDiscoveryModal";
import { MapViewerModal } from "./MapViewerModal";
import styles from "./universes.module.css";

interface UniverseWorldTabProps {
  shelfId: string;
  universeName: string;
  maps: UniverseMapPublic[];
  resources: UniverseResourcePublic[];
  canEdit: boolean;
  onChanged: () => Promise<void> | void;
}

interface UniverseRelationshipRow {
  id: string;
  relationshipType: string;
  source: ShelfWorkSummary;
  target: ShelfWorkSummary;
}

export function UniverseWorldTab({
  shelfId,
  universeName,
  maps,
  resources,
  canEdit,
  onChanged,
}: UniverseWorldTabProps) {
  const { t } = useTranslation("universes");
  const [activeMap, setActiveMap] = useState<UniverseMapPublic | null>(null);
  const [revealedSpoilers, setRevealedSpoilers] = useState<Set<string>>(
    new Set(),
  );
  const [addingMap, setAddingMap] = useState(false);
  const [mapName, setMapName] = useState("");
  const [mapType, setMapType] = useState<UniverseMapType>("world");
  const [mapRegion, setMapRegion] = useState("");
  const [mapContinuity, setMapContinuity] = useState("");
  const [mapDesc, setMapDesc] = useState("");
  const [mapSpoiler, setMapSpoiler] = useState("");
  const [mapAttribution, setMapAttribution] = useState("");
  const [mapImageTargetId, setMapImageTargetId] = useState<string | null>(null);

  const [addingResource, setAddingResource] = useState(false);
  const [resName, setResName] = useState("");
  const [resType, setResType] = useState<UniverseResourceType>("wiki");
  const [resUrl, setResUrl] = useState("");
  const [resDesc, setResDesc] = useState("");
  const [resAttribution, setResAttribution] = useState("");

  const [relationships, setRelationships] = useState<UniverseRelationshipRow[]>(
    [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ data: UniverseRelationshipRow[] }>(
      `/universes/${shelfId}/relationships`,
    )
      .then((res) => setRelationships(res.data))
      .catch(() => setRelationships([]));
  }, [shelfId]);

  async function createMap(event: React.FormEvent) {
    event.preventDefault();
    if (!mapName.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api(`/universes/${shelfId}/maps`, {
        method: "POST",
        body: JSON.stringify({
          name: mapName.trim(),
          mapType,
          region: mapRegion.trim() || null,
          continuity: mapContinuity.trim() || null,
          description: mapDesc.trim() || null,
          spoilerNote: mapSpoiler.trim() || null,
          attribution: mapAttribution.trim() || null,
        }),
      });
      setMapName("");
      setMapRegion("");
      setMapContinuity("");
      setMapDesc("");
      setMapSpoiler("");
      setMapAttribution("");
      setAddingMap(false);
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not add map");
    } finally {
      setBusy(false);
    }
  }

  async function deleteMap(mapId: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/universes/${shelfId}/maps/${mapId}`, { method: "DELETE" });
      await onChanged();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not delete map",
      );
    } finally {
      setBusy(false);
    }
  }

  async function uploadMapFile(mapId: string, file: File) {
    const body = new FormData();
    body.append("file", file);
    const res = await fetch(
      `/api/v1/universes/${shelfId}/maps/${mapId}/image`,
      {
        method: "POST",
        credentials: "include",
        body,
      },
    );
    if (!res.ok) throw new Error(`Map image upload failed (${res.status})`);
    await onChanged();
  }

  async function importMapImage(
    mapId: string,
    payload: {
      imageUrl: string;
      sourceUrl?: string | null;
      attribution?: string | null;
    },
  ) {
    await api(`/universes/${shelfId}/maps/${mapId}`, {
      method: "PATCH",
      body: JSON.stringify({
        remoteImageUrl: payload.imageUrl,
        approveRemoteDownload: true,
        sourceUrl: payload.sourceUrl ?? payload.imageUrl,
        attribution: payload.attribution ?? null,
      }),
    });
    await onChanged();
  }

  async function createResource(event: React.FormEvent) {
    event.preventDefault();
    if (!resName.trim() || !resUrl.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api(`/universes/${shelfId}/resources`, {
        method: "POST",
        body: JSON.stringify({
          name: resName.trim(),
          resourceType: resType,
          url: resUrl.trim(),
          description: resDesc.trim() || null,
          attribution: resAttribution.trim() || null,
        }),
      });
      setResName("");
      setResUrl("");
      setResDesc("");
      setResAttribution("");
      setAddingResource(false);
      await onChanged();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not add resource",
      );
    } finally {
      setBusy(false);
    }
  }

  async function deleteResource(resourceId: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/universes/${shelfId}/resources/${resourceId}`, {
        method: "DELETE",
      });
      await onChanged();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not delete resource",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.overviewStack}>
      {error && <p role="alert">{error}</p>}

      {/* Maps & Atlases */}
      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>{t("world.mapsTitle")}</h2>
          {canEdit && (
            <Button
              type="button"
              size="sm"
              onClick={() => setAddingMap((v) => !v)}
            >
              {t("world.addMap")}
            </Button>
          )}
        </div>

        {addingMap && (
          <form
            className={styles.panelCard}
            onSubmit={(e) => void createMap(e)}
          >
            <div className={styles.formRow}>
              <FormField label="Map name">
                <Input
                  value={mapName}
                  onChange={(e) => setMapName(e.target.value)}
                  placeholder="World of Erilea"
                  required
                />
              </FormField>
              <FormField label="Type">
                <Select
                  value={mapType}
                  onChange={(e) =>
                    setMapType(e.target.value as UniverseMapType)
                  }
                >
                  {UNIVERSE_MAP_TYPES.map((mt) => (
                    <option key={mt} value={mt}>
                      {mt.replace("_", " ")}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Region">
                <Input
                  value={mapRegion}
                  onChange={(e) => setMapRegion(e.target.value)}
                  placeholder="Erilea / Exandria / Galaxy"
                />
              </FormField>
              <FormField label="Continuity">
                <Input
                  value={mapContinuity}
                  onChange={(e) => setMapContinuity(e.target.value)}
                  placeholder="Canon / Legends"
                />
              </FormField>
            </div>
            <FormField label="Description">
              <TextArea
                rows={2}
                value={mapDesc}
                onChange={(e) => setMapDesc(e.target.value)}
              />
            </FormField>
            <div className={styles.formRow}>
              <FormField label="Spoiler note (optional)">
                <Input
                  value={mapSpoiler}
                  onChange={(e) => setMapSpoiler(e.target.value)}
                  placeholder="Spoilers for Book 4"
                />
              </FormField>
              <FormField label="Attribution (optional)">
                <Input
                  value={mapAttribution}
                  onChange={(e) => setMapAttribution(e.target.value)}
                />
              </FormField>
            </div>
            <div className={styles.heroActions}>
              <Button type="submit" variant="primary" disabled={busy}>
                Save map
              </Button>
              <Button type="button" onClick={() => setAddingMap(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {maps.length === 0 ? (
          <p className={styles.workMeta}>{t("world.noMaps")}</p>
        ) : (
          <div className={styles.cardGrid}>
            {maps.map((map) => {
              const hidden =
                Boolean(map.spoilerNote) && !revealedSpoilers.has(map.id);
              return (
                <article key={map.id} className={styles.mapCard}>
                  {hidden ? (
                    <div className={styles.spoilerBox}>
                      <strong>{map.name}</strong>
                      <span className={styles.workMeta}>
                        {t("world.spoilerMapNote", { note: map.spoilerNote })}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() =>
                          setRevealedSpoilers((prev) =>
                            new Set(prev).add(map.id),
                          )
                        }
                      >
                        {t("world.revealMap")}
                      </Button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={styles.mapCardThumb}
                      onClick={() => setActiveMap(map)}
                      aria-label={`${t("world.openMap")}: ${map.name}`}
                    >
                      {map.fileId ? (
                        <img
                          src={`/api/v1/universes/assets/${map.fileId}`}
                          alt={map.name}
                          loading="lazy"
                        />
                      ) : (
                        <span className={styles.workMeta}>No image yet</span>
                      )}
                    </button>
                  )}
                  <div className={styles.mapCardBody}>
                    <strong>{map.name}</strong>
                    <div className={styles.heroMetaRow}>
                      <Tag>{map.mapType.replace("_", " ")}</Tag>
                      {map.region && <Tag>{map.region}</Tag>}
                      {map.continuity && <Tag>{map.continuity}</Tag>}
                    </div>
                    {map.description && (
                      <p className={styles.workMeta}>{map.description}</p>
                    )}
                    <div className={styles.heroActions}>
                      {map.fileId && !hidden && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => setActiveMap(map)}
                        >
                          {t("world.openMap")}
                        </Button>
                      )}
                      {canEdit && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => setMapImageTargetId(map.id)}
                          >
                            {map.fileId
                              ? "Replace image"
                              : "Discover / upload image"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={busy}
                            onClick={() => void deleteMap(map.id)}
                          >
                            Delete
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Curated Lore & Wiki Resources */}
      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>{t("world.resourcesTitle")}</h2>
          {canEdit && (
            <Button
              type="button"
              size="sm"
              onClick={() => setAddingResource((v) => !v)}
            >
              {t("world.addResource")}
            </Button>
          )}
        </div>

        {addingResource && (
          <form
            className={styles.panelCard}
            onSubmit={(e) => void createResource(e)}
          >
            <div className={styles.formRow}>
              <FormField label="Resource name">
                <Input
                  value={resName}
                  onChange={(e) => setResName(e.target.value)}
                  placeholder="Official Wiki"
                  required
                />
              </FormField>
              <FormField label="Type">
                <Select
                  value={resType}
                  onChange={(e) =>
                    setResType(e.target.value as UniverseResourceType)
                  }
                >
                  {UNIVERSE_RESOURCE_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {rt}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="URL">
                <Input
                  type="url"
                  value={resUrl}
                  onChange={(e) => setResUrl(e.target.value)}
                  placeholder="https://..."
                  required
                />
              </FormField>
            </div>
            <FormField label="Description">
              <Input
                value={resDesc}
                onChange={(e) => setResDesc(e.target.value)}
              />
            </FormField>
            <div className={styles.heroActions}>
              <Button type="submit" variant="primary" disabled={busy}>
                Save resource
              </Button>
              <Button type="button" onClick={() => setAddingResource(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {resources.length === 0 ? (
          <p className={styles.workMeta}>{t("world.noResources")}</p>
        ) : (
          <div className={styles.cardGrid}>
            {resources.map((res) => (
              <article key={res.id} className={styles.resourceCard}>
                <div className={styles.heroTopRow}>
                  <a
                    href={res.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontWeight: 600 }}
                  >
                    {res.name}
                  </a>
                  <Tag>{res.resourceType}</Tag>
                </div>
                {res.description && (
                  <p className={styles.workMeta}>{res.description}</p>
                )}
                {res.attribution && (
                  <span className={styles.workMeta}>{res.attribution}</span>
                )}
                {canEdit && (
                  <div>
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => void deleteResource(res.id)}
                    >
                      Delete
                    </Button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Canonical Cross-Domain Work Relationships */}
      {relationships.length > 0 && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>
            {t("world.relationshipsTitle")}
          </h2>
          <div className={styles.cardGrid}>
            {relationships.map((rel) => (
              <article key={rel.id} className={styles.resourceCard}>
                <div className={styles.heroMetaRow}>
                  <Link to={rel.source.href ?? "#"}>
                    <strong>{rel.source.title}</strong>
                  </Link>
                  <Tag>{rel.relationshipType.replace(/_/g, " ")}</Tag>
                  <Link to={rel.target.href ?? "#"}>
                    <strong>{rel.target.title}</strong>
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <MapViewerModal map={activeMap} onClose={() => setActiveMap(null)} />

      {mapImageTargetId && (
        <ImageDiscoveryModal
          open={true}
          onClose={() => setMapImageTargetId(null)}
          defaultQuery={universeName}
          purpose="universe_map"
          onApproveRemote={(payload) =>
            importMapImage(mapImageTargetId, payload)
          }
          onUploadFile={(file) => uploadMapFile(mapImageTargetId, file)}
        />
      )}
    </div>
  );
}
