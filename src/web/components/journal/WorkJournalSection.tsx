import { useCallback, useEffect, useState } from "react";
import { api, formatApiError } from "../../app/api";
import { Button } from "../primitives";
import { Notice, Tag } from "../ui";
import { EmptyState } from "../states";
import { JournalComposerDialog } from "./JournalComposerDialog";
import { formatSourceLabel, type JournalProjectionItem } from "./types";
import styles from "./journal.module.css";

interface CommunityProjection {
  reviews: Array<{
    id: string;
    userId: string;
    displayName: string;
    discriminator?: string | null;
    profileHandle?: string | null;
    isFollowed: boolean;
    title: string | null;
    summary: string | null;
    body: string | null;
    recommendation: string | null;
    publishedAt: string | null;
  }>;
  quotes: Array<{
    id: string;
    userId: string;
    displayName: string;
    discriminator?: string | null;
    profileHandle?: string | null;
    isFollowed: boolean;
    kind: string;
    content: string;
    note: string | null;
    createdAt: string;
  }>;
}

export interface WorkJournalSectionProps {
  workType: string;
  workId: string;
  workTitle?: string;
}

export function WorkJournalSection({
  workType,
  workId,
  workTitle,
}: WorkJournalSectionProps) {
  const [personal, setPersonal] = useState<JournalProjectionItem[]>([]);
  const [community, setCommunity] = useState<CommunityProjection | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, cRes] = await Promise.all([
        api<{ data: JournalProjectionItem[] }>(
          `/works/${encodeURIComponent(workType)}/${encodeURIComponent(workId)}/journal`,
        ),
        api<{ data: CommunityProjection }>(
          `/works/${encodeURIComponent(workType)}/${encodeURIComponent(workId)}/community`,
        ),
      ]);
      setPersonal(Array.isArray(pRes.data) ? pRes.data : []);
      setCommunity({
        reviews: Array.isArray(cRes.data?.reviews) ? cRes.data.reviews : [],
        quotes: Array.isArray(cRes.data?.quotes) ? cRes.data.quotes : [],
      });
    } catch (err) {
      setError(
        formatApiError(err, "Could not load journal and community entries."),
      );
    } finally {
      setLoading(false);
    }
  }, [workType, workId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function deleteEntry(entryId: string) {
    try {
      await api(`/journal/entries/${entryId}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(formatApiError(err, "Could not delete entry."));
    }
  }

  return (
    <section
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-4)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "var(--space-2)",
        }}
      >
        <h3 style={{ margin: 0 }}>Your Journal</h3>
        <Button
          variant="primary"
          size="sm"
          onClick={() => setComposerOpen(true)}
        >
          + Add entry
        </Button>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {!loading && personal.length === 0 ? (
        <EmptyState
          title="No journal entries yet"
          detail="Notes, quotes, highlights, bookmarks, and reviews for this work (and verified equivalent editions) appear here."
        />
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-3)",
          }}
        >
          {personal.map((item) => (
            <article
              key={`${item.kind}-${item.id}`}
              className={styles.entryCard}
            >
              <div className={styles.entryHeader}>
                <div className={styles.entryMeta}>
                  <Tag role="accent">{item.kind}</Tag>
                  <Tag role="neutral">{item.visibility}</Tag>
                  <Tag role="neutral">{formatSourceLabel(item.sourceType)}</Tag>
                  {item.isEquivalentWork ? (
                    <Tag role="neutral">Equivalent edition</Tag>
                  ) : null}
                  <span>{new Date(item.createdAt).toLocaleDateString()}</span>
                </div>
                {item.kind === "note" ||
                item.kind === "quote" ||
                item.kind === "highlight" ? (
                  <Button
                    variant="subtle"
                    size="sm"
                    onClick={() => void deleteEntry(item.id)}
                  >
                    Delete
                  </Button>
                ) : null}
              </div>
              {item.kind === "quote" ? (
                <blockquote className={styles.entryQuote}>
                  {item.content}
                </blockquote>
              ) : item.content ? (
                <p style={{ margin: 0 }}>{item.content}</p>
              ) : null}
              {item.note ? (
                <p
                  style={{
                    margin: 0,
                    fontSize: "var(--font-size-sm)",
                    color: "var(--color-text-muted)",
                  }}
                >
                  {item.note}
                </p>
              ) : null}
            </article>
          ))}
        </div>
      )}

      {community &&
      ((community.reviews?.length ?? 0) > 0 ||
        (community.quotes?.length ?? 0) > 0) ? (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-3)",
            marginTop: "var(--space-3)",
          }}
        >
          <h3 style={{ margin: 0 }}>Community</h3>
          {community.reviews.map((rv) => (
            <article key={rv.id} className={styles.entryCard}>
              <div className={styles.entryMeta}>
                <strong>{rv.displayName}</strong>
                {rv.discriminator ? <span>#{rv.discriminator}</span> : null}
                {rv.isFollowed ? <Tag role="accent">Following</Tag> : null}
                <Tag role="neutral">Review</Tag>
              </div>
              {rv.summary ? <strong>{rv.summary}</strong> : null}
              {rv.body ? <p style={{ margin: 0 }}>{rv.body}</p> : null}
            </article>
          ))}
          {community.quotes.map((q) => (
            <article key={q.id} className={styles.entryCard}>
              <div className={styles.entryMeta}>
                <strong>{q.displayName}</strong>
                {q.discriminator ? <span>#{q.discriminator}</span> : null}
                {q.isFollowed ? <Tag role="accent">Following</Tag> : null}
                <Tag role="neutral">{q.kind}</Tag>
              </div>
              <blockquote className={styles.entryQuote}>{q.content}</blockquote>
              {q.note ? (
                <p
                  style={{
                    margin: 0,
                    fontSize: "var(--font-size-sm)",
                    color: "var(--color-text-muted)",
                  }}
                >
                  {q.note}
                </p>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}

      <JournalComposerDialog
        open={composerOpen}
        onOpenChange={setComposerOpen}
        context={{ workType, workId, workTitle }}
        onSaved={() => void load()}
      />
    </section>
  );
}
