import { ShareWithClub } from "../../components/clubs/ShareWithClub";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ReadingLocator } from "@shared/books";
import type {
  ReadingJournalEntryKind,
  ReadingJournalEntryPublic,
} from "@shared/reading-journal";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { useBookJournal } from "../../../hooks/books/useBookJournal";
import { Button, Select, TextArea } from "../../../components/primitives";
import {
  FormField,
  Notice,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
} from "../../../components/ui";
import { useBookDetailContext } from "./detail/BookDetailContext";
import { WorkJournalSection } from "../../../components/journal/WorkJournalSection";
import { WorkSocialContextSection } from "../../../components/social/WorkSocialContextSection";
import {
  formatLocatorExcerpt,
  formatLocatorLabel,
  locatorProgression,
} from "../../../components/work-detail/locatorPreview";
import styles from "../../../components/work-detail/work-detail.module.css";

type JournalTab = "bookmarks" | "annotations" | "quotes" | "journal";

function compareLocators(a: ReadingLocator, b: ReadingLocator): number {
  const ap = locatorProgression(a) ?? 0;
  const bp = locatorProgression(b) ?? 0;
  return ap - bp;
}

export function BookJournalPage() {
  const { t } = useTranslation("books");
  const canWrite = usePermission(PERMISSIONS.BOOKS_READ);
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

  const historicalRepMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const rep of book?.historicalRepresentations ?? []) {
      map.set(
        rep.id,
        `${rep.format.toUpperCase()} (${rep.status ?? "retired"})`,
      );
    }
    return map;
  }, [book?.historicalRepresentations]);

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
    return <Notice tone="danger">{t("journalLoadError")}</Notice>;
  }
  if (!book) return null;

  return (
    <div className={styles.section}>
      <p className={styles.readingStateMeta}>{t("journalPageIntro")}</p>

      <Tabs
        selectedKey={tab}
        onSelectionChange={(key) => setTab(String(key) as JournalTab)}
      >
        <TabList aria-label={t("readingJournal")}>
          <Tab id="bookmarks">
            {t("bookmarks")} ({bookmarks.length})
          </Tab>
          <Tab id="annotations">
            {t("annotations")} ({annotations.length})
          </Tab>
          <Tab id="quotes">
            {t("quotesTab")}
            {quoteAnnotations.length > 0 ? ` (${quoteAnnotations.length})` : ""}
          </Tab>
          <Tab id="journal">
            {t("journalTab")} ({entries.length})
          </Tab>
        </TabList>

        <TabPanel id="bookmarks">
          <section className={styles.section}>
            {sortedBookmarks.length === 0 ? (
              <p className={styles.journalCounts}>
                {t("journalBookmarksEmpty")}
              </p>
            ) : (
              <ul className={styles.journalList}>
                {sortedBookmarks.map((bookmark) => {
                  const historicalLabel = bookmark.representationId
                    ? historicalRepMap.get(bookmark.representationId)
                    : undefined;
                  return (
                    <li key={bookmark.id} className={styles.journalItem}>
                      <div className={styles.sessionCardHeader}>
                        <span className={styles.journalItemLocation}>
                          {formatLocatorLabel(bookmark.locator)}
                        </span>
                        {historicalLabel && (
                          <Tag role="warning" variant="soft">
                            {t("historicalRepLabel", {
                              defaultValue: "Historical · {{rep}}",
                              rep: historicalLabel,
                            })}
                          </Tag>
                        )}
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
                  );
                })}
              </ul>
            )}
          </section>
        </TabPanel>

        <TabPanel id="annotations">
          <section className={styles.section}>
            {sortedAnnotations.length === 0 ? (
              <p className={styles.journalCounts}>
                {t("journalAnnotationsEmpty")}
              </p>
            ) : (
              <ul className={styles.journalList}>
                {sortedAnnotations.map((annotation) => {
                  const historicalLabel = annotation.representationId
                    ? historicalRepMap.get(annotation.representationId)
                    : undefined;
                  return (
                    <li key={annotation.id} className={styles.journalItem}>
                      <div className={styles.sessionCardHeader}>
                        <span className={styles.journalItemLocation}>
                          {formatLocatorLabel(annotation.locator)}
                        </span>
                        {historicalLabel && (
                          <Tag role="warning" variant="soft">
                            {t("historicalRepLabel", {
                              defaultValue: "Historical · {{rep}}",
                              rep: historicalLabel,
                            })}
                          </Tag>
                        )}
                      </div>
                      {annotation.highlightText && (
                        <p className={styles.journalItemExcerpt}>
                          {annotation.highlightText}
                        </p>
                      )}
                      <ShareWithClub
                        workId={book.id}
                        sourceAnnotationId={annotation.id}
                        locator={annotation.locator}
                      />
                      {annotation.note && (
                        <p className={styles.readingStateMeta}>
                          {annotation.note}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </TabPanel>

        <TabPanel id="quotes">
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
        </TabPanel>

        <TabPanel id="journal">
          <section className={styles.section}>
            {actionError && <Notice tone="danger">{actionError}</Notice>}

            {canWrite && (
              <form
                className={styles.readingState}
                onSubmit={(e) => void onCreateEntry(e)}
              >
                <h2 className={styles.sectionTitle}>{t("journalAddEntry")}</h2>
                <FormField
                  label={t("journalEntryKind")}
                  htmlFor="journal-create-kind"
                >
                  <Select
                    id="journal-create-kind"
                    value={entryKind}
                    onChange={(event) =>
                      setEntryKind(
                        event.target.value as ReadingJournalEntryKind,
                      )
                    }
                  >
                    <option value="note">{t("journalKindNote")}</option>
                    <option value="quote">{t("journalKindQuote")}</option>
                    <option value="highlight">
                      {t("journalKindHighlight")}
                    </option>
                  </Select>
                </FormField>
                <FormField
                  label={t("journalEntryContent")}
                  htmlFor="journal-create-content"
                  required
                >
                  <TextArea
                    id="journal-create-content"
                    value={entryContent}
                    onChange={(event) => setEntryContent(event.target.value)}
                    maxLength={20000}
                    rows={4}
                    required
                  />
                </FormField>
                <FormField
                  label={t("journalEntryNote")}
                  htmlFor="journal-create-note"
                >
                  <TextArea
                    id="journal-create-note"
                    value={entryNote}
                    onChange={(event) => setEntryNote(event.target.value)}
                    maxLength={10000}
                    rows={2}
                  />
                </FormField>
                <div>
                  <Button type="submit" variant="primary" disabled={saving}>
                    {t("journalSaveEntry")}
                  </Button>
                </div>
              </form>
            )}

            {entries.length === 0 ? (
              <p className={styles.journalCounts}>{t("journalEntriesEmpty")}</p>
            ) : (
              <ul className={styles.journalList}>
                {entries.map((entry) => (
                  <li key={entry.id} className={styles.journalItem}>
                    {editingEntryId === entry.id ? (
                      <form
                        className={styles.readingState}
                        onSubmit={(event) =>
                          void onUpdateEntry(event, entry.id)
                        }
                      >
                        <FormField
                          label={t("journalEntryKind")}
                          htmlFor={`journal-edit-kind-${entry.id}`}
                        >
                          <Select
                            id={`journal-edit-kind-${entry.id}`}
                            value={editKind}
                            onChange={(event) =>
                              setEditKind(
                                event.target.value as ReadingJournalEntryKind,
                              )
                            }
                          >
                            <option value="note">{t("journalKindNote")}</option>
                            <option value="quote">
                              {t("journalKindQuote")}
                            </option>
                            <option value="highlight">
                              {t("journalKindHighlight")}
                            </option>
                          </Select>
                        </FormField>
                        <FormField
                          label={t("journalEntryContent")}
                          htmlFor={`journal-edit-content-${entry.id}`}
                          required
                        >
                          <TextArea
                            id={`journal-edit-content-${entry.id}`}
                            value={editContent}
                            onChange={(event) =>
                              setEditContent(event.target.value)
                            }
                            maxLength={20000}
                            rows={4}
                            required
                          />
                        </FormField>
                        <FormField
                          label={t("journalEntryNote")}
                          htmlFor={`journal-edit-note-${entry.id}`}
                        >
                          <TextArea
                            id={`journal-edit-note-${entry.id}`}
                            value={editNote}
                            onChange={(event) =>
                              setEditNote(event.target.value)
                            }
                            maxLength={10000}
                            rows={2}
                          />
                        </FormField>
                        <div className={styles.readingStateActions}>
                          <Button
                            type="submit"
                            variant="primary"
                            disabled={saving}
                          >
                            {t("save")}
                          </Button>
                          <Button
                            type="button"
                            onClick={() => setEditingEntryId(null)}
                            disabled={saving}
                          >
                            {t("cancel")}
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div className={styles.journalItemLocation}>
                          <Tag role="accent" variant="soft">
                            {entry.kind === "note"
                              ? t("journalKindNote")
                              : entry.kind === "quote"
                                ? t("journalKindQuote")
                                : t("journalKindHighlight")}
                          </Tag>
                        </div>
                        <p className={styles.journalItemExcerpt}>
                          {entry.content}
                        </p>
                        {entry.note && (
                          <p className={styles.readingStateMeta}>
                            {entry.note}
                          </p>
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
                        {canWrite && (
                          <div
                            className={styles.readingStateActions}
                            style={{ marginTop: "var(--space-2)" }}
                          >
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
                          </div>
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </TabPanel>
      </Tabs>
      {book ? (
        <>
          <WorkJournalSection
            workType="book"
            workId={book.id}
            workTitle={book.title}
          />
          <WorkSocialContextSection workType="book" workId={book.id} />
        </>
      ) : null}
    </div>
  );
}
