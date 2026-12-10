import { ShareWithClub } from "../../components/clubs/ShareWithClub";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ReadingLocator } from "@shared/books";
import type {
  ReadingJournalEntryKind,
  ReadingJournalEntryPublic,
} from "@shared/reading-journal";
import { useBookJournal } from "../../../hooks/books/useBookJournal";
import { Button } from "../../../components/primitives";
import { useBookDetailContext } from "./detail/BookDetailContext";
import {
  formatLocatorExcerpt,
  formatLocatorLabel,
  locatorProgression,
} from "../../../components/work-detail/locatorPreview";
import styles from "../../../components/work-detail/work-detail.module.css";
import bookStyles from "../../../components/books/books.module.css";

type JournalTab = "bookmarks" | "annotations" | "quotes" | "journal";

function compareLocators(a: ReadingLocator, b: ReadingLocator): number {
  const ap = locatorProgression(a) ?? 0;
  const bp = locatorProgression(b) ?? 0;
  return ap - bp;
}

export function BookJournalPage() {
  const { t } = useTranslation("books");
  const { slug, book } = useBookDetailContext();
  const {
    bookmarks,
    annotations,
    entries,
    loading,
    error,
    createEntry,
    updateEntry,
    deleteEntry,
  } = useBookJournal(slug);
  const [tab, setTab] = useState<JournalTab>("bookmarks");
  const [entryKind, setEntryKind] = useState<ReadingJournalEntryKind>("note");
  const [entryContent, setEntryContent] = useState("");
  const [entryNote, setEntryNote] = useState("");
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editKind, setEditKind] = useState<ReadingJournalEntryKind>("note");
  const [editContent, setEditContent] = useState("");
  const [editNote, setEditNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const sortedBookmarks = useMemo(
    () => [...bookmarks].sort((a, b) => compareLocators(a.locator, b.locator)),
    [bookmarks],
  );
  const sortedAnnotations = useMemo(
    () =>
      [...annotations].sort((a, b) => compareLocators(a.locator, b.locator)),
    [annotations],
  );
  const quoteAnnotations = useMemo(
    () => annotations.filter((a) => a.highlightText && !a.note),
    [annotations],
  );

  async function onCreateEntry(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setActionError(null);
    try {
      await createEntry({
        kind: entryKind,
        content: entryContent,
        note: entryNote || null,
        mappingQuality: "independent",
      });
      setEntryContent("");
      setEntryNote("");
    } catch (reason) {
      setActionError(
        reason instanceof Error ? reason.message : t("journalSaveError"),
      );
    } finally {
      setSaving(false);
    }
  }

  async function onDeleteEntry(entryId: string) {
    setActionError(null);
    try {
      await deleteEntry(entryId);
    } catch (reason) {
      setActionError(
        reason instanceof Error ? reason.message : t("journalDeleteError"),
      );
    }
  }

  function onStartEditing(entry: ReadingJournalEntryPublic) {
    setEditingEntryId(entry.id);
    setEditKind(entry.kind);
    setEditContent(entry.content);
    setEditNote(entry.note ?? "");
    setActionError(null);
  }

  async function onUpdateEntry(event: React.FormEvent, entryId: string) {
    event.preventDefault();
    setSaving(true);
    setActionError(null);
    try {
      await updateEntry(entryId, {
        kind: editKind,
        content: editContent,
        note: editNote || null,
      });
      setEditingEntryId(null);
    } catch (reason) {
      setActionError(
        reason instanceof Error ? reason.message : t("journalUpdateError"),
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading) return null;
  if (error) {
    return <p className={styles.journalCounts}>{t("journalLoadError")}</p>;
  }
  if (!book) return null;

  const tabs: { id: JournalTab; label: string; count?: number }[] = [
    { id: "bookmarks", label: t("bookmarks"), count: bookmarks.length },
    { id: "annotations", label: t("annotations"), count: annotations.length },
    {
      id: "quotes",
      label: t("quotesTab"),
      count: quoteAnnotations.length || undefined,
    },
    { id: "journal", label: t("journalTab") },
  ];

  return (
    <>
      <p className={styles.readingStateMeta}>{t("journalPageIntro")}</p>

      <nav className={styles.chipList} aria-label={t("readingJournal")}>
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`${styles.chip} ${tab === item.id ? bookStyles.moduleSubnavActive : ""}`}
            onClick={() => setTab(item.id)}
            aria-current={tab === item.id ? "true" : undefined}
          >
            {item.label}
            {item.count != null ? ` (${item.count})` : ""}
          </button>
        ))}
      </nav>

      {tab === "bookmarks" && (
        <section className={styles.section}>
          {sortedBookmarks.length === 0 ? (
            <p className={styles.journalCounts}>{t("journalBookmarksEmpty")}</p>
          ) : (
            <ul className={styles.journalList}>
              {sortedBookmarks.map((bookmark) => (
                <li key={bookmark.id} className={styles.journalItem}>
                  <div className={styles.journalItemLocation}>
                    {formatLocatorLabel(bookmark.locator)}
                  </div>
                  {formatLocatorExcerpt(
                    bookmark.locator,
                    undefined,
                    bookmark.label ?? undefined,
                  ) && (
                    <p className={styles.journalItemExcerpt}>
                      {formatLocatorExcerpt(
                        bookmark.locator,
                        undefined,
                        bookmark.label ?? undefined,
                      )}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "annotations" && (
        <section className={styles.section}>
          {sortedAnnotations.length === 0 ? (
            <p className={styles.journalCounts}>
              {t("journalAnnotationsEmpty")}
            </p>
          ) : (
            <ul className={styles.journalList}>
              {sortedAnnotations.map((annotation) => (
                <li key={annotation.id} className={styles.journalItem}>
                  <div className={styles.journalItemLocation}>
                    {formatLocatorLabel(annotation.locator)}
                  </div>
                  {annotation.highlightText && (
                    <p className={styles.journalItemExcerpt}>
                      {annotation.highlightText}
                    </p>
                  )}
                  <ShareWithClub
                    workId={book?.id}
                    sourceAnnotationId={annotation.id}
                    locator={annotation.locator}
                  />
                  {annotation.note && (
                    <p className={styles.readingStateMeta}>{annotation.note}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "quotes" && (
        <section className={styles.section}>
          {quoteAnnotations.length === 0 ? (
            <p className={styles.journalCounts}>{t("quotesEmpty")}</p>
          ) : (
            <>
              <p className={styles.journalCounts}>{t("quotesApproxNote")}</p>
              <ul className={styles.journalList}>
                {quoteAnnotations.map((annotation) => (
                  <li key={annotation.id} className={styles.journalItem}>
                    <div className={styles.journalItemLocation}>
                      {formatLocatorLabel(annotation.locator)}
                    </div>
                    <p className={styles.journalItemExcerpt}>
                      {annotation.highlightText}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {tab === "journal" && (
        <section className={styles.section}>
          {actionError && (
            <p className={styles.journalCounts} role="alert">
              {actionError}
            </p>
          )}
          <form className={styles.readingState} onSubmit={onCreateEntry}>
            <h2 className={styles.sectionTitle}>{t("journalAddEntry")}</h2>
            <label>
              {t("journalEntryKind")}
              <select
                value={entryKind}
                onChange={(event) =>
                  setEntryKind(event.target.value as ReadingJournalEntryKind)
                }
              >
                <option value="note">{t("journalKindNote")}</option>
                <option value="quote">{t("journalKindQuote")}</option>
                <option value="highlight">{t("journalKindHighlight")}</option>
              </select>
            </label>
            <label>
              {t("journalEntryContent")}
              <textarea
                value={entryContent}
                onChange={(event) => setEntryContent(event.target.value)}
                maxLength={20000}
                required
              />
            </label>
            <label>
              {t("journalEntryNote")}
              <textarea
                value={entryNote}
                onChange={(event) => setEntryNote(event.target.value)}
                maxLength={10000}
              />
            </label>
            <Button type="submit" variant="primary" disabled={saving}>
              {t("journalSaveEntry")}
            </Button>
          </form>

          {entries.length === 0 ? (
            <p className={styles.journalCounts}>{t("journalEntriesEmpty")}</p>
          ) : (
            <ul className={styles.journalList}>
              {entries.map((entry) => (
                <li key={entry.id} className={styles.journalItem}>
                  {editingEntryId === entry.id ? (
                    <form
                      className={styles.readingState}
                      onSubmit={(event) => void onUpdateEntry(event, entry.id)}
                    >
                      <label>
                        {t("journalEntryKind")}
                        <select
                          value={editKind}
                          onChange={(event) =>
                            setEditKind(
                              event.target.value as ReadingJournalEntryKind,
                            )
                          }
                        >
                          <option value="note">{t("journalKindNote")}</option>
                          <option value="quote">{t("journalKindQuote")}</option>
                          <option value="highlight">
                            {t("journalKindHighlight")}
                          </option>
                        </select>
                      </label>
                      <label>
                        {t("journalEntryContent")}
                        <textarea
                          value={editContent}
                          onChange={(event) =>
                            setEditContent(event.target.value)
                          }
                          maxLength={20000}
                          required
                        />
                      </label>
                      <label>
                        {t("journalEntryNote")}
                        <textarea
                          value={editNote}
                          onChange={(event) => setEditNote(event.target.value)}
                          maxLength={10000}
                        />
                      </label>
                      <Button type="submit" variant="primary" disabled={saving}>
                        {t("save")}
                      </Button>
                      <Button
                        type="button"
                        onClick={() => setEditingEntryId(null)}
                        disabled={saving}
                      >
                        {t("cancel")}
                      </Button>
                    </form>
                  ) : (
                    <>
                      <div className={styles.journalItemLocation}>
                        {entry.kind === "note"
                          ? t("journalKindNote")
                          : entry.kind === "quote"
                            ? t("journalKindQuote")
                            : t("journalKindHighlight")}
                      </div>
                      <p className={styles.journalItemExcerpt}>
                        {entry.content}
                      </p>
                      {entry.note && (
                        <p className={styles.readingStateMeta}>{entry.note}</p>
                      )}
                      {entry.location && (
                        <p className={styles.readingStateMeta}>
                          {t("journalLocation", {
                            location:
                              entry.location.kind === "page"
                                ? `${t("manualPage")} ${entry.location.page}`
                                : entry.location.kind === "chapter"
                                  ? entry.location.label
                                  : entry.location.kind === "percentage"
                                    ? `${Math.round(entry.location.value)}%`
                                    : entry.location.kind === "temporal"
                                      ? `${Math.floor(entry.location.seconds)}s`
                                      : entry.location.resourceId,
                          })}
                        </p>
                      )}
                      <Button
                        type="button"
                        onClick={() => onStartEditing(entry)}
                      >
                        {t("edit")}
                      </Button>
                      <Button
                        type="button"
                        onClick={() => void onDeleteEntry(entry.id)}
                      >
                        {t("delete")}
                      </Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
