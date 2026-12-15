import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { AudiobookDetail } from "@shared/audiobooks";
import type { SlugStatus } from "@shared/media-identity";
import { api } from "../../api";
import { useAuth } from "../../auth-context";
import { accountQueryScope, queryKeys } from "../../../query/query-keys";
import { Button, TextField } from "../../../components/primitives";
import { audiobookPath } from "../../../routes/paths";
import styles from "../../../components/audiobooks/audiobooks.module.css";

export function AudiobookEditPage() {
  const { t } = useTranslation("audiobooks");
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const scope = user ? accountQueryScope(user) : null;
  const isNew = !slug || slug === "new";
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [description, setDescription] = useState("");
  const [authors, setAuthors] = useState("");
  const [narrators, setNarrators] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isNew || !slug) return;
    void api<{ data: AudiobookDetail }>(`/audiobooks/${slug}`).then((r) => {
      setTitle(r.data.title);
      setSubtitle(r.data.subtitle ?? "");
      setDescription(r.data.description ?? "");
      setAuthors(r.data.authors.map((a) => a.name).join(", "));
      setNarrators(r.data.narrators.map((n) => n.name).join(", "));
    });
  }, [slug, isNew]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const authorList = authors
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);
    const narratorList = narrators
      .split(",")
      .map((n) => n.trim())
      .filter(Boolean);
    const body = {
      title,
      subtitle: subtitle || undefined,
      description: description || undefined,
      authors: authorList.length ? authorList : undefined,
      narrators: narratorList.length ? narratorList : undefined,
    };

    try {
      if (isNew) {
        const res = await api<{
          data: { id: string; slug: string; slugStatus: SlugStatus };
        }>("/audiobooks", {
          method: "POST",
          body: JSON.stringify(body),
        });
        if (scope) {
          await queryClient.invalidateQueries({
            queryKey: queryKeys.audiobooks.listRoot(scope),
          });
        }
        navigate(audiobookPath(res.data.slug));
      } else {
        await api(`/audiobooks/${slug}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        if (scope && slug) {
          await queryClient.invalidateQueries({
            queryKey: queryKeys.audiobooks.detail(scope, slug),
          });
        }
        if (scope) {
          await queryClient.invalidateQueries({
            queryKey: queryKeys.audiobooks.listRoot(scope),
          });
        }
        navigate(audiobookPath(slug!));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("saveError"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.managementPage}>
      <h1 className={styles.pageTitle}>
        {isNew ? t("createTitle") : t("editTitle")}
      </h1>
      {error && (
        <div className={styles.errorBanner} role="alert">
          {error}
        </div>
      )}
      <form className={styles.managementForm} onSubmit={onSubmit}>
        <TextField
          label={t("titleField")}
          id="title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
        <TextField
          label={t("subtitleField")}
          id="subtitle"
          value={subtitle}
          onChange={(e) => setSubtitle(e.target.value)}
        />
        <TextField
          label={t("descriptionField")}
          id="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <TextField
          label={t("authorsLabel")}
          id="authors"
          value={authors}
          onChange={(e) => setAuthors(e.target.value)}
        />
        <TextField
          label={t("narratorsLabel")}
          id="narrators"
          value={narrators}
          onChange={(e) => setNarrators(e.target.value)}
        />
        <div className={styles.managementActions}>
          <Button type="submit" variant="primary" disabled={saving}>
            {t("save")}
          </Button>
          <Button type="button" onClick={() => navigate(-1)}>
            {t("cancel")}
          </Button>
        </div>
      </form>
    </div>
  );
}
