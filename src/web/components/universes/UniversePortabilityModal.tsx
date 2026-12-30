import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, apiText } from "../../app/api";
import { Button, Checkbox, Select, TextArea } from "../primitives";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  FormField,
  Tag,
} from "../ui";
import styles from "./universes.module.css";

interface UniversePortabilityModalProps {
  open: boolean;
  mode: "import" | "export";
  shelfId?: string;
  universeName?: string;
  onClose: () => void;
  onImported?: (shelfId: string) => void;
}

interface ImportPreview {
  document: {
    id: string;
    name: string;
    description: string | null;
    tagline: string | null;
    subShelfCount: number;
    orderCount: number;
    mapCount: number;
    resourceCount: number;
    playlistCount: number;
  };
  mode: "create" | "merge" | "replace";
  matchedShelf: { id: string; name: string } | null;
  conflicts: string[];
  orderPreviews: Array<{
    id: string;
    name: string;
    type: string;
    entryCount: number;
    resolvedCount: number;
    unresolvedCount: number;
  }>;
  remoteAssets: Array<{ slot: string; name: string; url: string }>;
}

export function UniversePortabilityModal({
  open,
  mode,
  shelfId,
  universeName,
  onClose,
  onImported,
}: UniversePortabilityModalProps) {
  const { t } = useTranslation("universes");
  const [yamlText, setYamlText] = useState("");
  const [importMode, setImportMode] = useState<"create" | "merge" | "replace">(
    shelfId ? "merge" : "create",
  );
  const [approveRemoteAssets, setApproveRemoteAssets] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [includeRules, setIncludeRules] = useState(true);
  const [includeSubShelves, setIncludeSubShelves] = useState(true);
  const [includeOrders, setIncludeOrders] = useState(true);
  const [includeMaps, setIncludeMaps] = useState(true);
  const [includeResources, setIncludeResources] = useState(true);
  const [includePlaylists, setIncludePlaylists] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setNotice("");
    setPreview(null);
    if (mode === "export" && shelfId) {
      const params = new URLSearchParams({
        includeRules: String(includeRules),
        includeSubShelves: String(includeSubShelves),
        includeOrders: String(includeOrders),
        includeMaps: String(includeMaps),
        includeResources: String(includeResources),
        includePlaylists: String(includePlaylists),
      });
      setBusy(true);
      apiText(`/universes/${shelfId}/export?${params}`)
        .then((text) => setYamlText(text))
        .catch((err) =>
          setError(err instanceof Error ? err.message : "Export failed"),
        )
        .finally(() => setBusy(false));
    }
  }, [
    open,
    mode,
    shelfId,
    includeRules,
    includeSubShelves,
    includeOrders,
    includeMaps,
    includeResources,
    includePlaylists,
  ]);

  async function runPreview() {
    if (!yamlText.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<{ data: ImportPreview }>(
        "/universes/import/preview",
        {
          method: "POST",
          body: JSON.stringify({
            yaml: yamlText,
            mode: importMode,
            ...(importMode !== "create" && shelfId
              ? { targetShelfId: shelfId }
              : {}),
          }),
        },
      );
      setPreview(res.data);
    } catch (caught) {
      setPreview(null);
      setError(
        caught instanceof Error ? caught.message : "YAML validation failed",
      );
    } finally {
      setBusy(false);
    }
  }

  async function applyImport() {
    if (!yamlText.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<{
        data: { shelfId: string; warnings: string[] };
      }>("/universes/import", {
        method: "POST",
        body: JSON.stringify({
          yaml: yamlText,
          mode: importMode,
          ...(importMode !== "create" && shelfId
            ? { targetShelfId: shelfId }
            : {}),
          approveRemoteAssets,
        }),
      });
      onImported?.(res.data.shelfId);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  function downloadYaml() {
    const blob = new Blob([yamlText], {
      type: "application/yaml;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(universeName ?? "universe").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.yaml`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>
            {mode === "export"
              ? t("portability.exportTitle")
              : t("portability.importTitle")}
          </DialogTitle>
        </DialogHeader>
        <div className={styles.panelCard}>
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}

          {mode === "export" ? (
            <>
              <div className={styles.heroMetaRow}>
                <Checkbox isSelected={includeRules} onChange={setIncludeRules}>
                  Membership rules
                </Checkbox>
                <Checkbox
                  isSelected={includeSubShelves}
                  onChange={setIncludeSubShelves}
                >
                  Sub-shelves
                </Checkbox>
                <Checkbox
                  isSelected={includeOrders}
                  onChange={setIncludeOrders}
                >
                  Orders
                </Checkbox>
                <Checkbox isSelected={includeMaps} onChange={setIncludeMaps}>
                  Maps
                </Checkbox>
                <Checkbox
                  isSelected={includeResources}
                  onChange={setIncludeResources}
                >
                  Resources
                </Checkbox>
                <Checkbox
                  isSelected={includePlaylists}
                  onChange={setIncludePlaylists}
                >
                  External playlists
                </Checkbox>
              </div>
              <TextArea
                rows={16}
                value={yamlText}
                readOnly
                aria-label="Exported Universe YAML"
              />
              <div className={styles.heroActions}>
                <Button
                  type="button"
                  variant="primary"
                  disabled={busy || !yamlText}
                  onClick={downloadYaml}
                >
                  {t("portability.downloadYaml")}
                </Button>
                <Button
                  type="button"
                  disabled={busy || !yamlText}
                  onClick={() => {
                    void navigator.clipboard.writeText(yamlText);
                    setNotice(t("portability.copied"));
                  }}
                >
                  {t("portability.copyYaml")}
                </Button>
              </div>
            </>
          ) : (
            <>
              <FormField label={t("portability.modeLabel")}>
                <Select
                  value={importMode}
                  onChange={(e) =>
                    setImportMode(
                      e.target.value as "create" | "merge" | "replace",
                    )
                  }
                >
                  <option value="create">{t("portability.modeCreate")}</option>
                  {shelfId && (
                    <>
                      <option value="merge">
                        {t("portability.modeMerge")}
                      </option>
                      <option value="replace">
                        {t("portability.modeReplace")}
                      </option>
                    </>
                  )}
                </Select>
              </FormField>

              <FormField label={t("portability.pasteLabel")}>
                <TextArea
                  rows={12}
                  value={yamlText}
                  onChange={(e) => {
                    setYamlText(e.target.value);
                    setPreview(null);
                  }}
                  placeholder="schema_version: 1&#10;kind: universe&#10;id: my-universe&#10;name: My Universe"
                />
              </FormField>

              <div className={styles.heroActions}>
                <Button
                  type="button"
                  disabled={busy || !yamlText.trim()}
                  onClick={() => void runPreview()}
                >
                  {t("portability.previewButton")}
                </Button>
              </div>

              {preview && (
                <div className={styles.panelCard}>
                  <div>
                    <strong>{preview.document.name}</strong>{" "}
                    <Tag>{preview.document.id}</Tag>
                    {preview.document.tagline && (
                      <p className={styles.workMeta}>
                        {preview.document.tagline}
                      </p>
                    )}
                  </div>
                  <div className={styles.heroMetaRow}>
                    <Tag>{preview.document.subShelfCount} sub-shelves</Tag>
                    <Tag>{preview.document.orderCount} orders</Tag>
                    <Tag>{preview.document.mapCount} maps</Tag>
                    <Tag>{preview.document.resourceCount} resources</Tag>
                  </div>
                  {preview.conflicts.map((conflict, idx) => (
                    <p key={idx} role="alert">
                      {conflict}
                    </p>
                  ))}
                  {preview.orderPreviews.length > 0 && (
                    <div>
                      <strong>Orders resolution preview</strong>
                      <ul>
                        {preview.orderPreviews.map((o) => (
                          <li key={o.id}>
                            {o.name} ({o.entryCount} entries: {o.resolvedCount}{" "}
                            matched, {o.unresolvedCount} unresolved)
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {preview.remoteAssets.length > 0 && (
                    <div className={styles.section}>
                      <p className={styles.workMeta}>
                        {t("portability.remoteAssetsNotice", {
                          count: preview.remoteAssets.length,
                        })}
                      </p>
                      <Checkbox
                        isSelected={approveRemoteAssets}
                        onChange={setApproveRemoteAssets}
                      >
                        {t("portability.approveRemoteAssets")}
                      </Checkbox>
                    </div>
                  )}
                  <div>
                    <Button
                      type="button"
                      variant="primary"
                      disabled={busy}
                      onClick={() => void applyImport()}
                    >
                      {t("portability.confirmImport")}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
