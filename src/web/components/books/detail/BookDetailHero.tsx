import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  BookDetail,
  BookReadingStateDetail,
  PhysicalCopyPublic,
} from "@shared/books";
import { BookCover } from "../BookCover";
import { AddToShelfMenu } from "../AddToShelfMenu";
import { Button, Input, Select } from "../../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../ui/Dialog";
import { api } from "../../../app/api";
import { bookEditPath, bookReaderPath } from "../../../routes/paths";
import { usePermission } from "../../../app/auth-context";
import { PERMISSIONS } from "@shared/permissions";
import styles from "../../work-detail/work-detail.module.css";
import { WorkIdentity } from "../../work-detail/WorkIdentity";

type ReadingPhase = "unread" | "in_progress" | "finished";

function getReadingPhase(readingState: BookReadingStateDetail): ReadingPhase {
  if (readingState.finished) return "finished";
  if (readingState.started) return "in_progress";
  return "unread";
}

function progressPercent(readingState: BookReadingStateDetail): number | null {
  const pct =
    readingState.progress?.totalProgression ??
    readingState.progress?.progression ??
    null;
  return pct != null ? Math.round(pct * 100) : null;
}

interface BookDetailHeroProps {
  book: BookDetail;
  rating: number | null;
  onRatingChange: (rating: number | null) => void;
  onFavoriteToggle: () => void;
  onShelfChange?: () => void;
  onPhysicalChange?: () => void;
}

export function BookDetailHero({
  book,
  rating,
  onRatingChange,
  onFavoriteToggle,
  onShelfChange,
  onPhysicalChange,
}: BookDetailHeroProps) {
  const { t } = useTranslation("books");
  const navigate = useNavigate();
  const canEdit = usePermission(PERMISSIONS.BOOKS_WRITE);
  const canManagePhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const [physicalManagementEnabled, setPhysicalManagementEnabled] =
    useState(false);
  const [physicalSettingsError, setPhysicalSettingsError] = useState<
    string | null
  >(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [copyDraft, setCopyDraft] = useState({
    manifestationId: "",
    format: "",
    location: "",
    condition: "",
    isSigned: false,
    signer: "",
    copyNumber: "",
    notes: "",
  });
  const phase = getReadingPhase(book.readingState);
  const pct = progressPercent(book.readingState);
  const { readingState } = book;

  useEffect(() => {
    if (!canManagePhysical) return;
    let active = true;
    void api<{
      data: { physicalMediaManagementEnabled: boolean };
    }>("/settings/library")
      .then(({ data }) => {
        if (active) {
          setPhysicalManagementEnabled(data.physicalMediaManagementEnabled);
        }
      })
      .catch((cause: Error) => {
        if (active) setPhysicalSettingsError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [canManagePhysical]);

  async function registerPhysicalCopy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRegistering(true);
    setRegisterError(null);
    const copyData = {
      manifestationId: copyDraft.manifestationId || null,
      format: copyDraft.format || null,
      location: copyDraft.location || null,
      condition: copyDraft.condition || null,
      isSigned: copyDraft.isSigned,
      signer: copyDraft.signer || null,
      copyNumber: copyDraft.copyNumber ? Number(copyDraft.copyNumber) : null,
      notes: copyDraft.notes || null,
    };
    try {
      const current = await api<{ data: { id: string } | null }>(
        `/books/${book.slug}/physical-holding`,
      );
      if (current.data) {
        await api<{ data: PhysicalCopyPublic }>(
          `/books/${book.slug}/physical-copies`,
          {
            method: "POST",
            body: JSON.stringify(copyData),
          },
        );
      } else {
        await api(`/books/${book.slug}/physical-holding`, {
          method: "POST",
          body: JSON.stringify(
            copyDraft.manifestationId
              ? { manifestationId: copyDraft.manifestationId }
              : {},
          ),
        });
        const copies = await api<{ data: PhysicalCopyPublic[] }>(
          `/books/${book.slug}/physical-copies`,
        );
        const firstCopy = copies.data[0];
        if (!firstCopy) {
          throw new Error(
            "The physical copy could not be loaded after registration",
          );
        }
        await api(`/books/physical-copies/${firstCopy.id}`, {
          method: "PATCH",
          body: JSON.stringify(copyData),
        });
      }
      setRegisterOpen(false);
      setCopyDraft({
        manifestationId: "",
        format: "",
        location: "",
        condition: "",
        isSigned: false,
        signer: "",
        copyNumber: "",
        notes: "",
      });
      onPhysicalChange?.();
    } catch (cause) {
      setRegisterError(
        cause instanceof Error ? cause.message : "Could not register copy",
      );
    } finally {
      setRegistering(false);
    }
  }

  async function setRating(value: number) {
    await api(`/books/${book.slug}/rating`, {
      method: "PUT",
      body: JSON.stringify({ rating: value }),
    });
    onRatingChange(value);
  }

  async function clearRating() {
    await api(`/books/${book.slug}/rating`, {
      method: "PUT",
      body: JSON.stringify({ rating: null }),
    });
    onRatingChange(null);
  }

  function handlePrimaryAction() {
    if (readingState.canContinueInReader) {
      navigate(bookReaderPath(book.slug));
    }
  }

  const primaryLabel =
    phase === "unread"
      ? t("startReading")
      : phase === "finished"
        ? t("readAgain")
        : t("continueReading");

  const showPrimaryAction = readingState.canContinueInReader;

  return (
    <WorkIdentity
      artwork={<BookCover coverFileId={book.coverFileId} title={book.title} />}
    >
      <h1 className={styles.identityTitle}>{book.title}</h1>
      {book.subtitle && (
        <p className={styles.identitySubtitle}>{book.subtitle}</p>
      )}
      {book.authors.length > 0 && (
        <p className={styles.identityLinks}>
          {book.authors.map((a, i) => (
            <span key={a.id}>
              {i > 0 && ", "}
              {a.peopleSlug ? (
                <Link to={`/people/${a.peopleSlug}`}>{a.name}</Link>
              ) : (
                <Link
                  to={`/books/library?author=${encodeURIComponent(a.name)}`}
                >
                  {a.name}
                </Link>
              )}
            </span>
          ))}
        </p>
      )}
      {book.series && (
        <p className={styles.identityLinks}>
          <Link to={`/books/library?series=${book.series.id}`}>
            {book.series.name}
            {book.series.position != null && ` #${book.series.position}`}
          </Link>
        </p>
      )}

      {phase === "in_progress" && (
        <div className={styles.readingState}>
          <p className={styles.readingStateMain}>
            {pct != null
              ? t("continueReadingProgress", { percent: pct })
              : t("readingInProgress")}
          </p>
          {(readingState.progress?.title ||
            readingState.activeRepresentationLabel) && (
            <p className={styles.readingStateMeta}>
              {[
                readingState.progress?.title,
                readingState.activeRepresentationLabel,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          {pct != null && (
            <div className={styles.progressBar} aria-hidden>
              <div
                className={styles.progressFill}
                style={{ width: `${pct}%` }}
              />
            </div>
          )}
        </div>
      )}

      {phase === "finished" && (
        <p className={styles.readingStateMeta}>{t("readingFinished")}</p>
      )}

      <div className={styles.starRating} role="group" aria-label={t("rate")}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Button
            key={n}
            type="button"
            className={`${styles.starButton} ${rating != null && n <= rating ? styles.starFilled : ""}`}
            onClick={() => setRating(n)}
            aria-pressed={rating === n}
            aria-label={`${n} stars`}
          >
            ★
          </Button>
        ))}
        {rating != null && (
          <button
            type="button"
            className={styles.starClear}
            onClick={clearRating}
          >
            {t("clearRating")}
          </button>
        )}
      </div>

      <div className={styles.readingStateActions}>
        {showPrimaryAction && (
          <Button variant="primary" type="button" onClick={handlePrimaryAction}>
            {primaryLabel}
          </Button>
        )}
        <Button type="button" onClick={onFavoriteToggle}>
          {book.userState.favorite ? t("unfavorite") : t("favorite")}
        </Button>
        <AddToShelfMenu bookId={book.id} onAdded={onShelfChange} />
        {canManagePhysical && physicalManagementEnabled && (
          <Button type="button" onClick={() => setRegisterOpen(true)}>
            {t("registerPhysicalCopy")}
          </Button>
        )}
        {canEdit && (
          <Link to={bookEditPath(book.slug)} className={styles.journalLink}>
            {t("editMetadata")}
          </Link>
        )}
      </div>
      {physicalSettingsError && <p role="alert">{physicalSettingsError}</p>}
      <Dialog
        open={registerOpen}
        onOpenChange={(open) => {
          setRegisterOpen(open);
          if (!open) setRegisterError(null);
        }}
      >
        <DialogContent aria-label={t("registerPhysicalCopy")}>
          <form onSubmit={(event) => void registerPhysicalCopy(event)}>
            <DialogHeader>
              <DialogTitle>{t("registerPhysicalCopy")}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <label htmlFor="register-manifestation">
                {t("physicalManifestation")}
              </label>
              <Select
                id="register-manifestation"
                value={copyDraft.manifestationId}
                disabled={registering}
                onChange={(event) =>
                  setCopyDraft((current) => ({
                    ...current,
                    manifestationId: event.target.value,
                  }))
                }
              >
                <option value="">{t("physicalEditionUnknown")}</option>
                {book.manifestations.map((manifestation) => (
                  <option key={manifestation.id} value={manifestation.id}>
                    {manifestation.label ??
                      manifestation.externalId ??
                      t("physicalEditionUnknown")}
                  </option>
                ))}
              </Select>
              <label htmlFor="register-format">{t("physicalFormat")}</label>
              <Input
                id="register-format"
                value={copyDraft.format}
                disabled={registering}
                onChange={(event) =>
                  setCopyDraft((current) => ({
                    ...current,
                    format: event.target.value,
                  }))
                }
              />
              <label htmlFor="register-location">{t("physicalLocation")}</label>
              <Input
                id="register-location"
                value={copyDraft.location}
                disabled={registering}
                onChange={(event) =>
                  setCopyDraft((current) => ({
                    ...current,
                    location: event.target.value,
                  }))
                }
              />
              <label htmlFor="register-condition">
                {t("physicalCondition")}
              </label>
              <Input
                id="register-condition"
                value={copyDraft.condition}
                disabled={registering}
                onChange={(event) =>
                  setCopyDraft((current) => ({
                    ...current,
                    condition: event.target.value,
                  }))
                }
              />
              <label>
                <input
                  type="checkbox"
                  checked={copyDraft.isSigned}
                  disabled={registering}
                  onChange={(event) =>
                    setCopyDraft((current) => ({
                      ...current,
                      isSigned: event.target.checked,
                    }))
                  }
                />{" "}
                {t("physicalSignedLabel")}
              </label>
              <label htmlFor="register-signer">{t("physicalSigner")}</label>
              <Input
                id="register-signer"
                value={copyDraft.signer}
                disabled={registering}
                onChange={(event) =>
                  setCopyDraft((current) => ({
                    ...current,
                    signer: event.target.value,
                  }))
                }
              />
              <label htmlFor="register-copy-number">
                {t("physicalCopyNumberLabel")}
              </label>
              <Input
                id="register-copy-number"
                type="number"
                min={1}
                value={copyDraft.copyNumber}
                disabled={registering}
                onChange={(event) =>
                  setCopyDraft((current) => ({
                    ...current,
                    copyNumber: event.target.value,
                  }))
                }
              />
              <label htmlFor="register-notes">{t("physicalNotes")}</label>
              <Input
                id="register-notes"
                value={copyDraft.notes}
                disabled={registering}
                onChange={(event) =>
                  setCopyDraft((current) => ({
                    ...current,
                    notes: event.target.value,
                  }))
                }
              />
              {registerError && <p role="alert">{registerError}</p>}
            </DialogBody>
            <DialogFooter>
              <Button type="submit" variant="primary" disabled={registering}>
                {registering ? t("loading") : t("registerPhysicalCopy")}
              </Button>
              <Button
                type="button"
                disabled={registering}
                onClick={() => setRegisterOpen(false)}
              >
                {t("cancel")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </WorkIdentity>
  );
}
