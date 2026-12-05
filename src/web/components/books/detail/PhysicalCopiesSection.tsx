import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { BookDetail, PhysicalCopyPublic } from "@shared/books";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../../app/api";
import { usePermission } from "../../../app/auth-context";
import { Button, Input, Select } from "../../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../ui/Dialog";

interface PhysicalCopiesSectionProps {
  slug: string;
  manifestations: BookDetail["manifestations"];
  refreshVersion: number;
}

export function PhysicalCopiesSection({
  slug,
  manifestations,
  refreshVersion,
}: PhysicalCopiesSectionProps) {
  const { t } = useTranslation("books");
  const canManagePhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const [enabled, setEnabled] = useState(false);
  const [copies, setCopies] = useState<PhysicalCopyPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<PhysicalCopyPublic | null>(null);
  const [deleting, setDeleting] = useState<PhysicalCopyPublic | null>(null);
  const [saving, setSaving] = useState(false);

  const loadCopies = useCallback(async () => {
    const settings = await api<{
      data: { physicalMediaManagementEnabled: boolean };
    }>("/settings/library");
    if (!settings.data.physicalMediaManagementEnabled) {
      return { enabled: false, copies: [] as PhysicalCopyPublic[] };
    }
    const response = await api<{ data: PhysicalCopyPublic[] }>(
      `/books/${slug}/physical-copies`,
    );
    return { enabled: true, copies: response.data };
  }, [slug]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void loadCopies()
      .then((result) => {
        if (!active) return;
        setEnabled(result.enabled);
        setCopies(result.copies);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message || t("physicalCopiesLoadError"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadCopies, refreshVersion, t]);

  function updateEditing(patch: Partial<PhysicalCopyPublic>) {
    setEditing((current) => (current ? { ...current, ...patch } : null));
  }

  async function saveCopy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      await api(`/books/physical-copies/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          manifestationId: editing.manifestationId,
          format: editing.format,
          edition: editing.edition,
          location: editing.location,
          condition: editing.condition,
          isSigned: editing.isSigned,
          signer: editing.signer,
          copyNumber: editing.copyNumber,
          notes: editing.notes,
        }),
      });
      setEditing(null);
      const result = await loadCopies();
      setEnabled(result.enabled);
      setCopies(result.copies);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("physicalCopySaveError"),
      );
    } finally {
      setSaving(false);
    }
  }

  async function deleteCopy() {
    if (!deleting) return;
    setSaving(true);
    setError(null);
    try {
      await api(`/books/physical-copies/${deleting.id}`, { method: "DELETE" });
      setDeleting(null);
      const result = await loadCopies();
      setEnabled(result.enabled);
      setCopies(result.copies);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("physicalCopyDeleteError"),
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading || !enabled || copies.length === 0) {
    return error ? <p role="alert">{error}</p> : null;
  }

  function manifestationLabel(id: string | null) {
    if (!id) return t("physicalEditionUnknown");
    return (
      manifestations.find((manifestation) => manifestation.id === id)?.label ??
      t("physicalEditionUnknown")
    );
  }

  return (
    <section>
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>{t("myPhysicalCopies", { count: copies.length })}</summary>
        <ul>
          {copies.map((copy) => (
            <li key={copy.id}>
              <p>
                {manifestationLabel(copy.manifestationId)}
                {copy.format && ` · ${copy.format}`}
                {copy.edition && ` · ${copy.edition}`}
              </p>
              {copy.location && (
                <p>{t("physicalLocationValue", { value: copy.location })}</p>
              )}
              {copy.condition && (
                <p>{t("physicalConditionValue", { value: copy.condition })}</p>
              )}
              {(copy.isSigned || copy.copyNumber != null) && (
                <p>
                  {copy.isSigned &&
                    t("physicalSigned", {
                      signer: copy.signer ? `: ${copy.signer}` : "",
                    })}
                  {copy.isSigned && copy.copyNumber != null && " · "}
                  {copy.copyNumber != null &&
                    t("physicalCopyNumber", { number: copy.copyNumber })}
                </p>
              )}
              {copy.activeLoan && (
                <p role="status">{t("physicalCopyOnLoan")}</p>
              )}
              {canManagePhysical && (
                <div>
                  <Button type="button" onClick={() => setEditing({ ...copy })}>
                    {t("editPhysicalCopy")}
                  </Button>
                  <Button type="button" onClick={() => setDeleting(copy)}>
                    {t("deletePhysicalCopy")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </details>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      >
        <DialogContent aria-label={t("editPhysicalCopy")}>
          <DialogHeader>
            <DialogTitle>{t("editPhysicalCopy")}</DialogTitle>
          </DialogHeader>
          {editing && (
            <form onSubmit={(event) => void saveCopy(event)}>
              <DialogBody>
                <label htmlFor="copy-manifestation">
                  {t("physicalManifestation")}
                </label>
                <Select
                  id="copy-manifestation"
                  value={editing.manifestationId ?? ""}
                  disabled={saving}
                  onChange={(event) =>
                    updateEditing({
                      manifestationId: event.target.value || null,
                    })
                  }
                >
                  <option value="">{t("physicalEditionUnknown")}</option>
                  {manifestations.map((manifestation) => (
                    <option key={manifestation.id} value={manifestation.id}>
                      {manifestation.label ??
                        manifestation.externalId ??
                        t("physicalEditionUnknown")}
                    </option>
                  ))}
                </Select>
                <label htmlFor="copy-format">{t("physicalFormat")}</label>
                <Input
                  id="copy-format"
                  value={editing.format ?? ""}
                  disabled={saving}
                  onChange={(event) =>
                    updateEditing({ format: event.target.value || null })
                  }
                />
                <label htmlFor="copy-edition">{t("physicalEdition")}</label>
                <Input
                  id="copy-edition"
                  value={editing.edition ?? ""}
                  disabled={saving}
                  onChange={(event) =>
                    updateEditing({ edition: event.target.value || null })
                  }
                />
                <label htmlFor="copy-location">{t("physicalLocation")}</label>
                <Input
                  id="copy-location"
                  value={editing.location ?? ""}
                  disabled={saving}
                  onChange={(event) =>
                    updateEditing({ location: event.target.value || null })
                  }
                />
                <label htmlFor="copy-condition">{t("physicalCondition")}</label>
                <Input
                  id="copy-condition"
                  value={editing.condition ?? ""}
                  disabled={saving}
                  onChange={(event) =>
                    updateEditing({ condition: event.target.value || null })
                  }
                />
                <label>
                  <input
                    type="checkbox"
                    checked={editing.isSigned}
                    disabled={saving}
                    onChange={(event) =>
                      updateEditing({ isSigned: event.target.checked })
                    }
                  />{" "}
                  {t("physicalSignedLabel")}
                </label>
                <label htmlFor="copy-signer">{t("physicalSigner")}</label>
                <Input
                  id="copy-signer"
                  value={editing.signer ?? ""}
                  disabled={saving}
                  onChange={(event) =>
                    updateEditing({ signer: event.target.value || null })
                  }
                />
                <label htmlFor="copy-number">
                  {t("physicalCopyNumberLabel")}
                </label>
                <Input
                  id="copy-number"
                  type="number"
                  min={1}
                  value={editing.copyNumber ?? ""}
                  disabled={saving}
                  onChange={(event) =>
                    updateEditing({
                      copyNumber: event.target.value
                        ? Number(event.target.value)
                        : null,
                    })
                  }
                />
                <label htmlFor="copy-notes">{t("physicalNotes")}</label>
                <Input
                  id="copy-notes"
                  value={editing.notes ?? ""}
                  disabled={saving}
                  onChange={(event) =>
                    updateEditing({ notes: event.target.value || null })
                  }
                />
              </DialogBody>
              <DialogFooter>
                <Button type="submit" variant="primary" disabled={saving}>
                  {t("save")}
                </Button>
                <Button
                  type="button"
                  disabled={saving}
                  onClick={() => setEditing(null)}
                >
                  {t("cancel")}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        <DialogContent aria-label={t("deletePhysicalCopy")}>
          <DialogHeader>
            <DialogTitle>{t("deletePhysicalCopy")}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p>{t("deletePhysicalCopyConfirm")}</p>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="primary"
              disabled={saving}
              onClick={() => void deleteCopy()}
            >
              {t("deletePhysicalCopy")}
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => setDeleting(null)}
            >
              {t("cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
