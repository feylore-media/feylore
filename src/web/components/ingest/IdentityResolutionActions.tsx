import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { IngestIdentityCandidate } from "@shared/ingest";
import { api } from "../../app/api";
import { Button } from "../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/Dialog";
import styles from "./ingest.module.css";

export function IdentityResolutionActions({
  id,
  onResolved,
}: {
  id: string;
  onResolved: () => void;
}) {
  const { t } = useTranslation("ingest");
  const [open, setOpen] = useState(false);
  const [candidates, setCandidates] = useState<IngestIdentityCandidate[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openReview() {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ data: IngestIdentityCandidate[] }>(
        `/ingest/items/${id}/identity-candidates`,
      );
      setCandidates(result.data);
      setSelected(result.data[0]?.workId ?? "");
      setOpen(true);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("identityReviewError"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    const candidate = candidates.find((item) => item.workId === selected);
    if (!candidate) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/ingest/items/${id}/identity-resolution`, {
        method: "POST",
        body: JSON.stringify({
          workId: candidate.workId,
          workType: candidate.workType,
        }),
      });
      setOpen(false);
      onResolved();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("identityReviewError"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" disabled={busy} onClick={() => void openReview()}>
        {t("resolveIdentity")}
      </Button>
      {error && !open && <p role="alert">{error}</p>}
      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent aria-label={t("resolveIdentity")}>
          <DialogHeader>
            <DialogTitle>{t("resolveIdentity")}</DialogTitle>
            <DialogDescription>
              {t("identityReviewDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {candidates.length === 0 ? (
              <p>{t("identityNoCandidates")}</p>
            ) : (
              <label className={styles.identityCandidateField}>
                {t("identityCandidate")}
                <select
                  value={selected}
                  disabled={busy}
                  onChange={(event) => setSelected(event.target.value)}
                >
                  {candidates.map((candidate) => (
                    <option key={candidate.workId} value={candidate.workId}>
                      {candidate.title}
                      {candidate.authors.length
                        ? ` — ${candidate.authors.join(", ")}`
                        : ""}
                      {` (${t(candidate.ownedAs === "physical" ? "identityPhysical" : "identityLibrary")})`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {selected && (
              <p className={styles.hint}>
                {t("identityConfirm", {
                  title: candidates.find((item) => item.workId === selected)
                    ?.title,
                })}
              </p>
            )}
            {error && <p role="alert">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="primary"
              disabled={busy || !selected}
              onClick={() => void confirm()}
            >
              {t("identityConfirmAction")}
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t("identityCancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
