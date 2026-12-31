import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import {
  Button,
  Input,
  Select,
  TextArea,
} from "../../../components/primitives";
import { FormField } from "../../../components/ui";
import { ErrorState } from "../../../components/states";
import { api } from "../../api";
import styles from "./comics.module.css";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";

export function ComicCreatePage() {
  const { t } = useTranslation("comics");
  const canAddMedia = usePermission(PERMISSIONS.INGEST_WRITE);
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [seriesTitle, setSeriesTitle] = useState("");
  const [issueNumber, setIssueNumber] = useState("");
  const [kind, setKind] = useState("issue");
  const [url, setUrl] = useState("");
  const [provider, setProvider] = useState("manual");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  if (!canAddMedia)
    return <ErrorState message={t("addMediaPermissionRequired")} />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(false);
    try {
      const result = await api<{ data: { id: string } }>("/comics", {
        method: "POST",
        body: JSON.stringify({
          title,
          seriesTitle: seriesTitle || undefined,
          issueNumberText: issueNumber || undefined,
          publicationKind: kind,
          description: description || undefined,
          externalSources: url ? [{ provider, url }] : [],
        }),
      });
      navigate(`/comics/${result.data.id}`);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1>{t("addComic")}</h1>
      </header>
      <p className={styles.createHint}>{t("createComicHint")}</p>
      {error ? <ErrorState message={t("createComicError")} /> : null}
      <form
        className={styles.createForm}
        onSubmit={(event) => void submit(event)}
      >
        <FormField label={t("comicTitle")} htmlFor="comic-create-title">
          <Input
            id="comic-create-title"
            required
            maxLength={500}
            value={title}
            onChange={(event) => setTitle(event.currentTarget.value)}
          />
        </FormField>
        <FormField label={t("seriesTitle")} htmlFor="comic-create-series">
          <Input
            id="comic-create-series"
            maxLength={500}
            value={seriesTitle}
            onChange={(event) => setSeriesTitle(event.currentTarget.value)}
          />
        </FormField>
        <div className={styles.createRow}>
          <FormField label={t("publicationKind")} htmlFor="comic-create-kind">
            <Select
              id="comic-create-kind"
              value={kind}
              onChange={(event) => setKind(event.currentTarget.value)}
            >
              <option value="issue">{t("kindIssue")}</option>
              <option value="chapter">{t("kindChapter")}</option>
              <option value="volume">{t("kindVolume")}</option>
              <option value="graphic_novel">{t("kindGraphicNovel")}</option>
              <option value="trade_paperback">
                {t("kindCollectedEdition")}
              </option>
              <option value="annual">{t("kindAnnual")}</option>
              <option value="special">{t("kindSpecial")}</option>
            </Select>
          </FormField>
          <FormField label={t("issueNumber")} htmlFor="comic-create-number">
            <Input
              id="comic-create-number"
              maxLength={100}
              value={issueNumber}
              onChange={(event) => setIssueNumber(event.currentTarget.value)}
            />
          </FormField>
        </div>
        <FormField label={t("description")} htmlFor="comic-create-description">
          <TextArea
            id="comic-create-description"
            maxLength={20000}
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
          />
        </FormField>
        <FormField label={t("externalUrl")} htmlFor="comic-create-url">
          <Input
            id="comic-create-url"
            type="url"
            inputMode="url"
            placeholder="https://"
            value={url}
            onChange={(event) => setUrl(event.currentTarget.value)}
          />
        </FormField>
        {url ? (
          <FormField label={t("sourceName")} htmlFor="comic-create-source">
            <Input
              id="comic-create-source"
              maxLength={80}
              value={provider}
              onChange={(event) => setProvider(event.currentTarget.value)}
            />
          </FormField>
        ) : null}
        <div className={styles.createActions}>
          <Button type="button" variant="subtle" onPress={() => navigate(-1)}>
            {t("cancel")}
          </Button>
          <Button type="submit" isDisabled={saving || !title.trim()}>
            {saving ? t("saving") : t("saveComic")}
          </Button>
        </div>
      </form>
    </section>
  );
}
