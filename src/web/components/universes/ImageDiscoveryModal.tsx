import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  ImageDiscoveryCandidate,
  ImageDiscoveryPurpose,
  ImageDiscoveryResponse,
} from "@shared/image-discovery";
import { api } from "../../app/api";
import { Button, Checkbox, Input } from "../primitives";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  FileTriggerButton,
  FormField,
  Tag,
} from "../ui";
import styles from "./universes.module.css";

interface ImageDiscoveryModalProps {
  open: boolean;
  onClose: () => void;
  defaultQuery: string;
  purpose: ImageDiscoveryPurpose;
  onApproveRemote: (payload: {
    imageUrl: string;
    sourceUrl?: string | null;
    attribution?: string | null;
  }) => Promise<void>;
  onUploadFile: (file: File) => Promise<void>;
}

export function ImageDiscoveryModal({
  open,
  onClose,
  defaultQuery,
  purpose,
  onApproveRemote,
  onUploadFile,
}: ImageDiscoveryModalProps) {
  const { t } = useTranslation("universes");
  const [query, setQuery] = useState(defaultQuery);
  const [response, setResponse] = useState<ImageDiscoveryResponse | null>(null);
  const [directUrl, setDirectUrl] = useState("");
  const [directAttribution, setDirectAttribution] = useState("");
  const [directApproved, setDirectApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function runSearch(searchTerm: string) {
    const clean = searchTerm.trim();
    if (!clean) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<{ data: ImageDiscoveryResponse }>(
        `/images/discover?q=${encodeURIComponent(clean)}&purpose=${encodeURIComponent(purpose)}&limit=12`,
      );
      setResponse(res.data);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Image search failed",
      );
    } finally {
      setBusy(false);
    }
  }

  async function selectCandidate(candidate: ImageDiscoveryCandidate) {
    setBusy(true);
    setError("");
    try {
      await onApproveRemote({
        imageUrl: candidate.imageUrl,
        sourceUrl: candidate.sourceUrl,
        attribution: candidate.attribution,
      });
      onClose();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not import image",
      );
    } finally {
      setBusy(false);
    }
  }

  async function importDirect() {
    if (!directUrl.trim() || !directApproved) return;
    setBusy(true);
    setError("");
    try {
      await onApproveRemote({
        imageUrl: directUrl.trim(),
        sourceUrl: directUrl.trim(),
        attribution: directAttribution.trim() || null,
      });
      onClose();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not import URL",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleFileSelect(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      await onUploadFile(file);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Upload failed");
    } finally {
      setBusy(false);
    }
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
          <DialogTitle>{t("imageDiscovery.title")}</DialogTitle>
        </DialogHeader>
        <div className={styles.panelCard}>
          {error && <p role="alert">{error}</p>}

          <form
            className={styles.formRow}
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch(query);
            }}
          >
            <FormField label={t("imageDiscovery.searchLabel")}>
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={defaultQuery}
              />
            </FormField>
            <Button type="submit" variant="primary" disabled={busy}>
              {t("imageDiscovery.searchButton")}
            </Button>
          </form>

          {response?.suggestions && response.suggestions.length > 0 && (
            <div className={styles.heroMetaRow}>
              <span className={styles.workMeta}>
                {t("imageDiscovery.suggestions")}:
              </span>
              {response.suggestions.map((suggestion) => (
                <Button
                  key={suggestion}
                  type="button"
                  size="sm"
                  onClick={() => {
                    setQuery(suggestion);
                    void runSearch(suggestion);
                  }}
                >
                  {suggestion}
                </Button>
              ))}
            </div>
          )}

          {response?.warning && <p role="status">{response.warning}</p>}

          {response && response.results.length === 0 && (
            <p className={styles.workMeta}>{t("imageDiscovery.noResults")}</p>
          )}

          {response && response.results.length > 0 && (
            <div className={styles.imageCandidateGrid}>
              {response.results.map((candidate) => (
                <div key={candidate.id} className={styles.imageCandidateCard}>
                  <img
                    src={candidate.thumbnailUrl}
                    alt={candidate.title}
                    loading="lazy"
                  />
                  <div className={styles.imageCandidateBody}>
                    <strong>{candidate.title}</strong>
                    {candidate.width && candidate.height && (
                      <span className={styles.workMeta}>
                        {candidate.width} × {candidate.height}
                      </span>
                    )}
                    {candidate.attribution && (
                      <span className={styles.workMeta}>
                        {candidate.attribution}
                      </span>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      disabled={busy}
                      onClick={() => void selectCandidate(candidate)}
                    >
                      {t("imageDiscovery.selectCandidate")}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <hr />

          <div className={styles.section}>
            <FormField label={t("imageDiscovery.directUrlLabel")}>
              <Input
                type="url"
                value={directUrl}
                onChange={(e) => setDirectUrl(e.target.value)}
                placeholder="https://example.org/artwork.jpg"
              />
            </FormField>
            <FormField label="Attribution (optional)">
              <Input
                value={directAttribution}
                onChange={(e) => setDirectAttribution(e.target.value)}
                placeholder="Artist / Source / License"
              />
            </FormField>
            <Checkbox isSelected={directApproved} onChange={setDirectApproved}>
              {t("imageDiscovery.approveCheckbox")}
            </Checkbox>
            <div>
              <Button
                type="button"
                disabled={busy || !directUrl.trim() || !directApproved}
                onClick={() => void importDirect()}
              >
                {t("imageDiscovery.importUrl")}
              </Button>
            </div>
          </div>

          <hr />

          <div className={styles.formRow}>
            <FileTriggerButton
              label={t("imageDiscovery.uploadLabel")}
              acceptedFileTypes={["image/jpeg", "image/png", "image/webp"]}
              onSelect={(files) => void handleFileSelect(files)}
            />
            <Tag>JPEG, PNG, WebP · max 10 MB</Tag>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
