import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { BookManifestationDetail } from "@shared/books";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { Button, Input } from "../../../components/primitives";
import { ErrorState } from "../../../components/states";
import styles from "./comics.module.css";

export function ComicEditions({ comicRef }: { comicRef: string }) {
  const { t } = useTranslation("comics");
  const write = usePermission(PERMISSIONS.COMICS_WRITE);
  const client = useQueryClient();
  const [id, setId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [label, setLabel] = useState("");
  const [statement, setStatement] = useState("");
  const [publisher, setPublisher] = useState("");
  const [format, setFormat] = useState("");
  const key = ["account", "comics", "editions", comicRef];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api<{ data: { editions: BookManifestationDetail[] } }>(
        `/comics/${comicRef}/editions`,
        { signal },
      ),
  });
  const reset = () => {
    setId(null);
    setShowForm(false);
    setLabel("");
    setStatement("");
    setPublisher("");
    setFormat("");
  };
  const save = useMutation({
    mutationFn: () =>
      api(`/comics/${comicRef}/editions${id ? `/${id}` : ""}`, {
        method: id ? "PATCH" : "POST",
        body: JSON.stringify({
          label: label.trim(),
          editionStatement: statement.trim() || null,
          publisher: publisher.trim() || null,
          physicalFormat: format.trim() || null,
        }),
      }),
    onSuccess: () => {
      reset();
      void client.invalidateQueries({ queryKey: key });
    },
  });
  return (
    <section
      className={styles.physicalSection}
      aria-labelledby="comic-editions-heading"
    >
      <h2 id="comic-editions-heading">{t("editionsHeading")}</h2>
      <p>{t("editionsExplanation")}</p>
      {(query.isError || save.isError) && (
        <ErrorState message={t("editionsError")} />
      )}
      {query.data?.data.editions.map((edition) => (
        <article id={`edition-${edition.id}`} key={edition.id}>
          <h3>{edition.label}</h3>
          <p>
            {[
              edition.bibliographic?.editionStatement.value,
              edition.bibliographic?.publisher.value,
              edition.bibliographic?.physicalFormat.value,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {write && (
            <Button
              variant="subtle"
              onPress={() => {
                setId(edition.id);
                setShowForm(true);
                setLabel(edition.label ?? "");
                setStatement(
                  edition.bibliographic?.editionStatement.source === "explicit"
                    ? (edition.bibliographic.editionStatement.value ?? "")
                    : "",
                );
                setPublisher(
                  edition.bibliographic?.publisher.source === "explicit"
                    ? (edition.bibliographic.publisher.value ?? "")
                    : "",
                );
                setFormat(
                  edition.bibliographic?.physicalFormat.source === "explicit"
                    ? (edition.bibliographic.physicalFormat.value ?? "")
                    : "",
                );
              }}
            >
              {t("editEdition")}
            </Button>
          )}
        </article>
      ))}
      {write && !showForm && (
        <div>
          <Button
            type="button"
            variant="subtle"
            onPress={() => {
              reset();
              setShowForm(true);
            }}
          >
            {t("addEdition")}
          </Button>
        </div>
      )}
      {write && showForm && (
        <form
          className={styles.copyForm}
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <label>
            {t("editionLabel")}
            <Input
              required
              maxLength={200}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
          </label>
          <label>
            {t("editionStatement")}
            <Input
              maxLength={200}
              value={statement}
              onChange={(event) => setStatement(event.target.value)}
            />
          </label>
          <label>
            {t("publisher")}
            <Input
              maxLength={200}
              value={publisher}
              onChange={(event) => setPublisher(event.target.value)}
            />
          </label>
          <label>
            {t("physicalFormat")}
            <Input
              maxLength={80}
              value={format}
              onChange={(event) => setFormat(event.target.value)}
            />
          </label>
          <Button type="submit" isDisabled={save.isPending}>
            {t(id ? "saveEdition" : "addEdition")}
          </Button>
          <Button onPress={reset} variant="subtle">
            {t("cancel")}
          </Button>
        </form>
      )}
    </section>
  );
}
