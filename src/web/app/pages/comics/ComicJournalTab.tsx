import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ComicDetail } from "@shared/comics";
import { PERMISSIONS } from "@shared/permissions";
import type {
  ReadingJournalEntryKind,
  ReadingJournalEntryPublic,
} from "@shared/reading-journal";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import { Button, Select, TextArea } from "../../../components/primitives";
import { EmptyState, LoadingState } from "../../../components/states";
import {
  FormField,
  Notice,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
} from "../../../components/ui";
import { WorkDetailSection } from "../../../components/work-detail/WorkDetailSection";
import { WorkJournalSection } from "../../../components/journal/WorkJournalSection";
import { WorkSocialContextSection } from "../../../components/social/WorkSocialContextSection";
import workStyles from "../../../components/work-detail/work-detail.module.css";

interface ComicBookmarkRow {
  id: string;
  label: string | null;
  createdAt: string;
  locator: { pageIndex?: number; position?: number };
}

interface ComicAnnotationRow {
  id: string;
  note: string | null;
  highlightText: string | null;
  createdAt: string;
  locator: { pageIndex?: number; position?: number };
}

export function ComicJournalTab({ comic }: { comic: ComicDetail }) {
  const { t } = useTranslation("comics");
  const canWrite = usePermission(PERMISSIONS.COMICS_WRITE);
  const client = useQueryClient();
  const [entryKind, setEntryKind] = useState<ReadingJournalEntryKind>("note");
  const [entryContent, setEntryContent] = useState("");
  const [entryNote, setEntryNote] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const bookmarksQuery = useQuery({
    queryKey: ["account", "comics", comic.id, "bookmarks"],
    queryFn: ({ signal }) =>
      api<{ data: ComicBookmarkRow[] }>(
        `/comics/${encodeURIComponent(comic.id)}/bookmarks`,
        { signal },
      ),
  });
  const annotationsQuery = useQuery({
    queryKey: ["account", "comics", comic.id, "annotations"],
    queryFn: ({ signal }) =>
      api<{ data: ComicAnnotationRow[] }>(
        `/comics/${encodeURIComponent(comic.id)}/annotations`,
        { signal },
      ),
  });
  const entriesQuery = useQuery({
    queryKey: ["account", "comics", comic.id, "journal-entries"],
    queryFn: ({ signal }) =>
      api<{ data: ReadingJournalEntryPublic[] }>(
        `/comics/${encodeURIComponent(comic.id)}/journal-entries`,
        { signal },
      ),
  });

  const createEntry = useMutation({
    mutationFn: () =>
      api(`/comics/${encodeURIComponent(comic.id)}/journal-entries`, {
        method: "POST",
        body: JSON.stringify({
          kind: entryKind,
          content: entryContent,
          note: entryNote || null,
          mappingQuality: "independent",
        }),
      }),
    onSuccess: async () => {
      setEntryContent("");
      setEntryNote("");
      setErrorMsg(null);
      await client.invalidateQueries({
        queryKey: ["account", "comics", comic.id, "journal-entries"],
      });
    },
    onError: (e) => setErrorMsg(e instanceof Error ? e.message : "Failed"),
  });

  const deleteEntry = useMutation({
    mutationFn: (entryId: string) =>
      api(
        `/comics/${encodeURIComponent(comic.id)}/journal-entries/${encodeURIComponent(entryId)}`,
        { method: "DELETE" },
      ),
    onSuccess: () =>
      client.invalidateQueries({
        queryKey: ["account", "comics", comic.id, "journal-entries"],
      }),
  });

  if (
    bookmarksQuery.isPending ||
    annotationsQuery.isPending ||
    entriesQuery.isPending
  ) {
    return <LoadingState />;
  }

  const bookmarks = bookmarksQuery.data?.data ?? [];
  const annotations = annotationsQuery.data?.data ?? [];
  const entries = entriesQuery.data?.data ?? [];

  return (
    <WorkDetailSection label={t("tabJournal", { defaultValue: "Journal" })}>
      {errorMsg && <Notice tone="danger">{errorMsg}</Notice>}
      <Tabs defaultSelectedKey="bookmarks">
        <TabList aria-label={t("tabJournal", { defaultValue: "Journal" })}>
          <Tab id="bookmarks">
            {t("bookmarksHeading", { defaultValue: "Bookmarks" })} (
            {bookmarks.length})
          </Tab>
          <Tab id="notes">
            {t("annotationsHeading", { defaultValue: "Page notes" })} (
            {annotations.length})
          </Tab>
          <Tab id="entries">
            {t("journalEntriesHeading", { defaultValue: "Journal entries" })} (
            {entries.length})
          </Tab>
        </TabList>

        <TabPanel id="bookmarks">
          {bookmarks.length === 0 ? (
            <EmptyState
              ns="comics"
              titleKey="noJournalTitle"
              detailKey="noJournalDetail"
            />
          ) : (
            <ul className={workStyles.historyTimeline}>
              {bookmarks.map((bm) => (
                <li key={bm.id} className={workStyles.historyEventRow}>
                  <Link
                    to={`/read/comic/${comic.slug}?page=${(bm.locator.pageIndex ?? 0) + 1}`}
                  >
                    {bm.label ?? `Page ${(bm.locator.pageIndex ?? 0) + 1}`}
                  </Link>
                  {" · "}
                  <span>{bm.createdAt.slice(0, 10)}</span>
                </li>
              ))}
            </ul>
          )}
        </TabPanel>

        <TabPanel id="notes">
          {annotations.length === 0 ? (
            <EmptyState
              ns="comics"
              titleKey="noJournalTitle"
              detailKey="noJournalDetail"
            />
          ) : (
            <ul className={workStyles.historyTimeline}>
              {annotations.map((ann) => (
                <li key={ann.id} className={workStyles.historyEventRow}>
                  <Tag>Page {(ann.locator.pageIndex ?? 0) + 1}</Tag>{" "}
                  <span>{ann.note ?? ann.highlightText ?? "—"}</span>
                  {" · "}
                  <span>{ann.createdAt.slice(0, 10)}</span>
                </li>
              ))}
            </ul>
          )}
        </TabPanel>

        <TabPanel id="entries">
          {canWrite && (
            <form
              className={workStyles.section}
              onSubmit={(e) => {
                e.preventDefault();
                if (!entryContent.trim()) return;
                createEntry.mutate();
              }}
            >
              <FormField label={t("entryKindLabel", { defaultValue: "Kind" })}>
                <Select
                  value={entryKind}
                  onChange={(e) =>
                    setEntryKind(e.target.value as ReadingJournalEntryKind)
                  }
                >
                  <option value="note">Note</option>
                  <option value="quote">Quote</option>
                  <option value="highlight">Highlight</option>
                </Select>
              </FormField>
              <FormField
                label={t("entryContentLabel", { defaultValue: "Entry" })}
              >
                <TextArea
                  rows={3}
                  value={entryContent}
                  onChange={(e) => setEntryContent(e.target.value)}
                  placeholder="Write a reading note or reflection…"
                />
              </FormField>
              <FormField
                label={t("entryNoteLabel", {
                  defaultValue: "Additional note (optional)",
                })}
              >
                <TextArea
                  rows={2}
                  value={entryNote}
                  onChange={(e) => setEntryNote(e.target.value)}
                />
              </FormField>
              <div>
                <Button
                  type="submit"
                  variant="primary"
                  isDisabled={createEntry.isPending || !entryContent.trim()}
                >
                  {t("addJournalEntry", { defaultValue: "Add entry" })}
                </Button>
              </div>
            </form>
          )}

          {entries.length === 0 ? (
            <EmptyState
              ns="comics"
              titleKey="noJournalTitle"
              detailKey="noJournalDetail"
            />
          ) : (
            <ul className={workStyles.historyTimeline}>
              {entries.map((entry) => (
                <li key={entry.id} className={workStyles.historyEventRow}>
                  <Tag>{entry.kind}</Tag> <span>{entry.content}</span>
                  {entry.note && <span>— {entry.note}</span>}
                  {" · "}
                  <span>{entry.createdAt.slice(0, 10)}</span>
                  {canWrite && (
                    <Button
                      size="sm"
                      variant="subtle"
                      isDisabled={deleteEntry.isPending}
                      onPress={() => deleteEntry.mutate(entry.id)}
                    >
                      {t("delete", { defaultValue: "Delete" })}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </TabPanel>
      </Tabs>
      <WorkJournalSection
        workType="comic"
        workId={comic.id}
        workTitle={comic.title}
      />
      <WorkSocialContextSection workType="comic" workId={comic.id} />
    </WorkDetailSection>
  );
}
