import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  ShelfArtworkCandidate,
  ShelfArtworkMode,
  ShelfPublic,
} from "@shared/shelves";
import { api } from "../../app/api";
import { Button, Select } from "../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/Dialog";
import { ShelfArtworkView } from "./ShelfArtworkView";
import styles from "./shelf-artwork.module.css";

export function ShelfArtworkEditor({
  shelf,
  onSaved,
}: {
  shelf: ShelfPublic;
  onSaved: () => void;
}) {
  const { t } = useTranslation("shelves");
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ShelfArtworkMode>(shelf.artworkMode);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<ShelfArtworkCandidate[]>([]);
  const [selected, setSelected] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setFailed(false);
    void api<{ data: ShelfArtworkCandidate[] }>(
      `/shelves/${shelf.id}/artwork/candidates`,
    )
      .then(({ data }) => {
        if (active) {
          setCandidates(data);
          if (data.length) {
            const candidate = data.find((item) => item.selected) ?? data[0]!;
            setSelected(`${candidate.subjectType}:${candidate.subjectId}`);
          }
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, shelf.id]);

  const selectedCandidate = useMemo(
    () =>
      candidates.find(
        (candidate) =>
          `${candidate.subjectType}:${candidate.subjectId}` === selected,
      ),
    [candidates, selected],
  );
  useEffect(() => {
    if (!file) {
      setFilePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setFilePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const previewFileId =
    mode === "media"
      ? (selectedCandidate?.coverFileId ?? null)
      : mode === "upload" || mode === "automatic"
        ? shelf.artworkFileId
        : null;

  async function save() {
    setSaving(true);
    setFailed(false);
    try {
      if (mode === "upload" && file) {
        const formData = new FormData();
        formData.set("file", file, file.name);
        await api(`/shelves/${shelf.id}/artwork`, {
          method: "POST",
          body: formData,
        });
      } else {
        const body =
          mode === "media" && selectedCandidate
            ? {
                mode,
                subjectType: selectedCandidate.subjectType,
                subjectId: selectedCandidate.subjectId,
              }
            : { mode };
        await api(`/shelves/${shelf.id}/artwork`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
      }
      onSaved();
      setOpen(false);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button">{t("artworkEdit")}</Button>
      </DialogTrigger>
      <DialogContent aria-label={t("artworkTitle")}>
        <DialogHeader>
          <DialogTitle>{t("artworkTitle")}</DialogTitle>
        </DialogHeader>
        <DialogDescription>{t("artworkHelp")}</DialogDescription>
        <DialogBody>
          <div className={styles.preview}>
            {filePreviewUrl ? (
              <img
                src={filePreviewUrl}
                alt={t("artworkPreview")}
                className={styles.previewImage}
              />
            ) : (
              <ShelfArtworkView
                shelf={{
                  id: shelf.id,
                  icon: shelf.icon,
                  artworkFileId: previewFileId,
                }}
                className={styles.previewImage}
              />
            )}
          </div>
          <label className={styles.field}>
            {t("artworkMode")}
            <Select
              value={mode}
              onChange={(event) => {
                setMode(event.target.value as ShelfArtworkMode);
                setFile(null);
              }}
            >
              <option value="icon">{t("artworkIconOnly")}</option>
              <option value="automatic">{t("artworkAutomatic")}</option>
              <option value="media">{t("artworkChooseMedia")}</option>
              <option value="upload">{t("artworkUpload")}</option>
            </Select>
          </label>
          {mode === "media" && (
            <label className={styles.field}>
              {t("artworkMediaLabel")}
              <Select
                value={selected}
                onChange={(event) => setSelected(event.target.value)}
                disabled={loading || candidates.length === 0}
              >
                {candidates.map((candidate) => (
                  <option
                    key={`${candidate.subjectType}:${candidate.subjectId}`}
                    value={`${candidate.subjectType}:${candidate.subjectId}`}
                  >
                    {candidate.title} ({candidate.subjectType})
                  </option>
                ))}
              </Select>
              {candidates.length === 0 && !loading && (
                <span>{t("artworkNoCandidates")}</span>
              )}
            </label>
          )}
          {mode === "upload" && (
            <label className={styles.field}>
              {t("artworkUploadLabel")}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </label>
          )}
          {failed && <p role="alert">{t("artworkFailed")}</p>}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            onClick={() => setOpen(false)}
            disabled={saving}
          >
            {t("cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => void save()}
            disabled={
              saving ||
              loading ||
              (mode === "media" && !selectedCandidate) ||
              (mode === "upload" && !file)
            }
          >
            {saving ? t("artworkSaving") : t("artworkSave")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
