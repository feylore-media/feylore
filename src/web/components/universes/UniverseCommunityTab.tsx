import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  UniverseContributionKind,
  UniverseContributionPublic,
  UniverseSoundtrackSummary,
} from "@shared/universes";
import { UNIVERSE_CONTRIBUTION_KINDS } from "@shared/universes";
import { api } from "../../app/api";
import { Button, Input, Select } from "../primitives";
import { MentionText, MentionTextArea } from "../mentions";
import { FormField, Tag } from "../ui";
import styles from "./universes.module.css";

interface UniverseCommunityTabProps {
  shelfId: string;
  soundtracks: UniverseSoundtrackSummary[];
  canContribute: boolean;
  onChanged: () => Promise<void> | void;
}

export function UniverseCommunityTab({
  shelfId,
  soundtracks,
  canContribute,
  onChanged,
}: UniverseCommunityTabProps) {
  const { t } = useTranslation("universes");
  const [items, setItems] = useState<UniverseContributionPublic[]>([]);
  const [kindFilter, setKindFilter] = useState<string>("");
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<UniverseContributionKind>("recommendation");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [locatorLabel, setLocatorLabel] = useState("");
  const [externalTitle, setExternalTitle] = useState("");
  const [externalUrl, setExternalUrl] = useState("");
  const [spoilerWarning, setSpoilerWarning] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: "50" });
      if (kindFilter) params.set("kind", kindFilter);
      const res = await api<{
        data: { items: UniverseContributionPublic[]; total: number };
      }>(`/universes/${shelfId}/contributions?${params}`);
      setItems(res.data.items);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not load community contributions",
      );
    }
  }, [shelfId, kindFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api(`/universes/${shelfId}/contributions`, {
        method: "POST",
        body: JSON.stringify({
          kind,
          title: title.trim() || null,
          body: body.trim(),
          locatorLabel: locatorLabel.trim() || null,
          externalTitle: externalTitle.trim() || null,
          externalUrl: externalUrl.trim() || null,
          spoilerWarning: spoilerWarning.trim() || null,
        }),
      });
      setTitle("");
      setBody("");
      setLocatorLabel("");
      setExternalTitle("");
      setExternalUrl("");
      setSpoilerWarning("");
      setAdding(false);
      await load();
      await onChanged();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not share contribution",
      );
    } finally {
      setBusy(false);
    }
  }

  async function toggleFeature(item: UniverseContributionPublic) {
    setBusy(true);
    try {
      await api(`/universes/${shelfId}/contributions/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isFeatured: !item.isFeatured }),
      });
      await load();
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function remove(itemId: string) {
    setBusy(true);
    try {
      await api(`/universes/${shelfId}/contributions/${itemId}`, {
        method: "DELETE",
      });
      await load();
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.overviewStack}>
      {error && <p role="alert">{error}</p>}

      {soundtracks.length > 0 && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>
            {t("community.soundtracksTitle")}
          </h2>
          <div className={styles.cardGrid}>
            {soundtracks.map((pl) => (
              <article key={pl.id} className={styles.resourceCard}>
                <div className={styles.heroTopRow}>
                  {pl.external ? (
                    <a
                      href={pl.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontWeight: 600 }}
                    >
                      {pl.name}
                    </a>
                  ) : (
                    <Link to={pl.href} style={{ fontWeight: 600 }}>
                      {pl.name}
                    </Link>
                  )}
                  <Tag>
                    {pl.external ? "External" : `${pl.trackCount ?? 0} tracks`}
                  </Tag>
                </div>
                {pl.description && (
                  <p className={styles.workMeta}>{pl.description}</p>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>{t("community.title")}</h2>
            <p className={styles.sectionSubtitle}>{t("community.lead")}</p>
          </div>
          <div className={styles.heroActions}>
            <Select
              aria-label="Filter contribution type"
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
            >
              <option value="">All types</option>
              {UNIVERSE_CONTRIBUTION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`community.kinds.${k}`)}
                </option>
              ))}
            </Select>
            {canContribute && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setAdding((v) => !v)}
              >
                {t("community.addContribution")}
              </Button>
            )}
          </div>
        </div>

        {adding && (
          <form className={styles.panelCard} onSubmit={(e) => void submit(e)}>
            <div className={styles.formRow}>
              <FormField label="Contribution type">
                <Select
                  value={kind}
                  onChange={(e) =>
                    setKind(e.target.value as UniverseContributionKind)
                  }
                >
                  {UNIVERSE_CONTRIBUTION_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`community.kinds.${k}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Title (optional)">
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Headline or quote attribution"
                />
              </FormField>
              <FormField label="Position / Timestamp (optional)">
                <Input
                  value={locatorLabel}
                  onChange={(e) => setLocatorLabel(e.target.value)}
                  placeholder="Chapter 12 / 01:14:20"
                />
              </FormField>
            </div>
            <FormField label="Shared text">
              <MentionTextArea
                contextType="universe"
                contextId={shelfId}
                rows={3}
                value={body}
                onChange={setBody}
                required
              />
            </FormField>
            <div className={styles.formRow}>
              <FormField label="Related title (optional)">
                <Input
                  value={externalTitle}
                  onChange={(e) => setExternalTitle(e.target.value)}
                />
              </FormField>
              <FormField label="Related link (optional)">
                <Input
                  type="url"
                  value={externalUrl}
                  onChange={(e) => setExternalUrl(e.target.value)}
                  placeholder="https://..."
                />
              </FormField>
              <FormField label="Spoiler warning (optional)">
                <Input
                  value={spoilerWarning}
                  onChange={(e) => setSpoilerWarning(e.target.value)}
                  placeholder="Spoilers for finale"
                />
              </FormField>
            </div>
            <div className={styles.heroActions}>
              <Button type="submit" variant="primary" disabled={busy}>
                Share
              </Button>
              <Button type="button" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {items.length === 0 ? (
          <p className={styles.workMeta}>{t("community.noContributions")}</p>
        ) : (
          <div className={styles.cardGrid}>
            {items.map((item) => {
              const hidden =
                item.spoilerHiddenByProgress && !revealed.has(item.id);
              return (
                <article key={item.id} className={styles.contributionCard}>
                  <div className={styles.heroTopRow}>
                    <div className={styles.heroMetaRow}>
                      <Tag>{t(`community.kinds.${item.kind}`)}</Tag>
                      {item.isFeatured && (
                        <Tag>{t("community.featuredBadge")}</Tag>
                      )}
                      {item.locatorLabel && <Tag>{item.locatorLabel}</Tag>}
                    </div>
                    <span className={styles.workMeta}>
                      {item.authorDisplayName}
                    </span>
                  </div>
                  {item.title && <strong>{item.title}</strong>}
                  {hidden ? (
                    <div className={styles.spoilerBox}>
                      <span className={styles.workMeta}>
                        {item.spoilerWarning || t("community.spoilerHidden")}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() =>
                          setRevealed((prev) => new Set(prev).add(item.id))
                        }
                      >
                        {t("community.revealSpoiler")}
                      </Button>
                    </div>
                  ) : item.kind === "quote" ? (
                    <blockquote
                      className={styles.quoteBlock}
                      style={{ whiteSpace: "pre-wrap" }}
                    >
                      <MentionText
                        text={item.body}
                        mentions={item.mentions}
                      />
                    </blockquote>
                  ) : (
                    <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                      <MentionText
                        text={item.body}
                        mentions={item.mentions}
                      />
                    </p>
                  )}
                  {item.subjectTitle && item.subjectHref && (
                    <Link to={item.subjectHref} className={styles.workMeta}>
                      {item.subjectTitle}
                    </Link>
                  )}
                  {item.externalUrl && (
                    <a
                      href={item.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.workMeta}
                    >
                      {item.externalTitle || item.externalUrl}
                    </a>
                  )}
                  {(item.canFeature || item.canDelete) && (
                    <div className={styles.heroActions}>
                      {item.canFeature && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() => void toggleFeature(item)}
                        >
                          {item.isFeatured
                            ? t("community.unfeatureAction")
                            : t("community.featureAction")}
                        </Button>
                      )}
                      {item.canDelete && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() => void remove(item.id)}
                        >
                          {t("community.deleteAction")}
                        </Button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
