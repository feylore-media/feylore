import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { BookManifestationDetail } from "@shared/books";
import { api, formatApiError } from "../../../app/api";
import { Button, Input } from "../../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Notice,
} from "../../ui";
import { CustomMetadataFieldsEditor } from "../metadata-edit/CustomMetadataFieldsEditor";
import type { CustomFieldValueDto } from "@shared/custom-metadata-fields";

interface EditionEditorDialogProps {
  slug: string;
  edition: BookManifestationDetail | null;
  mode: "create" | "edit";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

export function EditionEditorDialog({
  slug,
  edition,
  mode,
  open,
  onOpenChange,
  onSaved,
}: EditionEditorDialogProps) {
  const { t } = useTranslation("books");
  const [label, setLabel] = useState("");
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [publisher, setPublisher] = useState("");
  const [publicationDate, setPublicationDate] = useState("");
  const [language, setLanguage] = useState("");
  const [editionStatement, setEditionStatement] = useState("");
  const [physicalFormat, setPhysicalFormat] = useState("");
  const [pageCount, setPageCount] = useState("");
  const [isbn13, setIsbn13] = useState("");
  const [isbn10, setIsbn10] = useState("");
  const [asin, setAsin] = useState("");
  const [customFields, setCustomFields] = useState<CustomFieldValueDto[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (mode === "edit" && edition) {
      const bib = edition.bibliographic;
      setLabel(edition.label ?? "");
      setTitle(bib?.title.source === "explicit" ? (bib.title.value ?? "") : "");
      setSubtitle(
        bib?.subtitle.source === "explicit" ? (bib.subtitle.value ?? "") : "",
      );
      setPublisher(
        bib?.publisher.source === "explicit" ? (bib.publisher.value ?? "") : "",
      );
      setPublicationDate(
        bib?.publicationDate.source === "explicit"
          ? (bib.publicationDate.value ?? "")
          : "",
      );
      setLanguage(
        bib?.language.source === "explicit" ? (bib.language.value ?? "") : "",
      );
      setEditionStatement(
        bib?.editionStatement.source === "explicit"
          ? (bib.editionStatement.value ?? "")
          : "",
      );
      setPhysicalFormat(
        bib?.physicalFormat.source === "explicit"
          ? (bib.physicalFormat.value ?? "")
          : "",
      );
      setPageCount(
        bib?.pageCount.source === "explicit" && bib.pageCount.value != null
          ? String(bib.pageCount.value)
          : "",
      );
      const ids = edition.identifiers ?? [];
      setIsbn13(
        ids.find((i) => i.type.toLowerCase() === "isbn_13")?.value ?? "",
      );
      setIsbn10(
        ids.find((i) => i.type.toLowerCase() === "isbn_10")?.value ?? "",
      );
      setAsin(ids.find((i) => i.type.toLowerCase() === "asin")?.value ?? "");

      void api<{ data: CustomFieldValueDto[] }>(
        `/books/${encodeURIComponent(slug)}/editions/${encodeURIComponent(edition.id)}/custom-fields?includeUnset=true`,
      )
        .then((res) => {
          setCustomFields(res.data);
          const nextVals: Record<string, unknown> = {};
          for (const item of res.data) {
            nextVals[item.key] = item.value;
          }
          setCustomValues(nextVals);
        })
        .catch(() => {
          setCustomFields([]);
          setCustomValues({});
        });
    } else {
      setLabel("");
      setTitle("");
      setSubtitle("");
      setPublisher("");
      setPublicationDate("");
      setLanguage("");
      setEditionStatement("");
      setPhysicalFormat("");
      setPageCount("");
      setIsbn13("");
      setIsbn10("");
      setAsin("");
      setCustomFields([]);
      setCustomValues({});
    }
  }, [open, mode, edition, slug]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const identifiers: Array<{ type: string; value: string }> = [];
      if (isbn13.trim())
        identifiers.push({ type: "isbn_13", value: isbn13.trim() });
      if (isbn10.trim())
        identifiers.push({ type: "isbn_10", value: isbn10.trim() });
      if (asin.trim()) identifiers.push({ type: "asin", value: asin.trim() });

      const parsedPages = pageCount.trim() ? Number(pageCount.trim()) : null;
      if (
        parsedPages !== null &&
        (!Number.isInteger(parsedPages) || parsedPages <= 0)
      ) {
        setError(
          t("invalidPageCount", {
            defaultValue: "Page count must be a positive whole number.",
          }),
        );
        setSaving(false);
        return;
      }

      const payload = {
        label: label.trim() || null,
        title: title.trim() || null,
        subtitle: subtitle.trim() || null,
        publisher: publisher.trim() || null,
        publicationDate: publicationDate.trim() || null,
        language: language.trim() || null,
        editionStatement: editionStatement.trim() || null,
        physicalFormat: physicalFormat.trim() || null,
        pageCount: parsedPages,
        identifiers,
      };

      if (mode === "create") {
        await api(`/books/${encodeURIComponent(slug)}/editions`, {
          method: "POST",
          body: JSON.stringify(payload),
        });
      } else if (edition) {
        await api(
          `/books/${encodeURIComponent(slug)}/editions/${encodeURIComponent(edition.id)}`,
          {
            method: "PATCH",
            body: JSON.stringify(payload),
          },
        );
        if (customFields.length > 0) {
          await api(
            `/books/${encodeURIComponent(slug)}/editions/${encodeURIComponent(edition.id)}/custom-fields`,
            {
              method: "PATCH",
              body: JSON.stringify({ values: customValues }),
            },
          );
        }
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setError(formatApiError(err, t("saveError")));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>
            {mode === "create"
              ? t("addEditionTitle", { defaultValue: "Add edition" })
              : t("editEditionTitle", { defaultValue: "Edit edition" })}
          </DialogTitle>
          <DialogDescription>
            {t("editEditionDescription", {
              defaultValue:
                "Leave Work-level fields blank to inherit from the Book Work. Edition identifiers, publisher, publication date, and page count are scoped specifically to this edition.",
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {error && <Notice tone="danger">{error}</Notice>}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))",
              gap: "var(--space-3)",
            }}
          >
            <FormField
              label={t("editionLabel", { defaultValue: "Edition label" })}
              htmlFor="ed-label"
            >
              <Input
                id="ed-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={t("editionLabelPlaceholder", {
                  defaultValue: "e.g., First Trade Paperback, Collector's EPUB",
                })}
              />
            </FormField>
            <FormField
              label={t("editionStatement", {
                defaultValue: "Edition statement",
              })}
              htmlFor="ed-statement"
            >
              <Input
                id="ed-statement"
                value={editionStatement}
                onChange={(e) => setEditionStatement(e.target.value)}
                placeholder={t("editionStatementPlaceholder", {
                  defaultValue: "e.g., Revised 2nd Edition",
                })}
              />
            </FormField>
            <FormField
              label={t("editionTitleOverride", {
                defaultValue: "Edition title (leave blank to inherit)",
              })}
              htmlFor="ed-title"
            >
              <Input
                id="ed-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </FormField>
            <FormField
              label={t("editionSubtitleOverride", {
                defaultValue: "Edition subtitle (leave blank to inherit)",
              })}
              htmlFor="ed-subtitle"
            >
              <Input
                id="ed-subtitle"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
              />
            </FormField>
            <FormField
              label={t("publisher", { defaultValue: "Publisher" })}
              htmlFor="ed-publisher"
            >
              <Input
                id="ed-publisher"
                value={publisher}
                onChange={(e) => setPublisher(e.target.value)}
              />
            </FormField>
            <FormField
              label={t("publicationDate", { defaultValue: "Publication date" })}
              htmlFor="ed-pubdate"
            >
              <Input
                id="ed-pubdate"
                value={publicationDate}
                onChange={(e) => setPublicationDate(e.target.value)}
                placeholder="YYYY-MM-DD"
              />
            </FormField>
            <FormField
              label={t("language", { defaultValue: "Language" })}
              htmlFor="ed-lang"
            >
              <Input
                id="ed-lang"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                placeholder="en"
              />
            </FormField>
            <FormField
              label={t("physicalFormat", { defaultValue: "Format / binding" })}
              htmlFor="ed-format"
            >
              <Input
                id="ed-format"
                value={physicalFormat}
                onChange={(e) => setPhysicalFormat(e.target.value)}
                placeholder={t("physicalFormatPlaceholder", {
                  defaultValue:
                    "e.g., Hardcover, Trade Paperback, Digital EPUB",
                })}
              />
            </FormField>
            <FormField
              label={t("pageCount", { defaultValue: "Page count" })}
              htmlFor="ed-pages"
            >
              <Input
                id="ed-pages"
                type="number"
                min={1}
                value={pageCount}
                onChange={(e) => setPageCount(e.target.value)}
              />
            </FormField>
            <FormField label="ISBN-13" htmlFor="ed-isbn13">
              <Input
                id="ed-isbn13"
                value={isbn13}
                onChange={(e) => setIsbn13(e.target.value)}
                placeholder="978..."
              />
            </FormField>
            <FormField label="ISBN-10" htmlFor="ed-isbn10">
              <Input
                id="ed-isbn10"
                value={isbn10}
                onChange={(e) => setIsbn10(e.target.value)}
              />
            </FormField>
            <FormField label="ASIN" htmlFor="ed-asin">
              <Input
                id="ed-asin"
                value={asin}
                onChange={(e) => setAsin(e.target.value)}
              />
            </FormField>
          </div>

          {mode === "edit" && customFields.length > 0 && (
            <div style={{ marginTop: "var(--space-4)" }}>
              <CustomMetadataFieldsEditor
                fields={customFields}
                getFieldValue={(key) => customValues[key] ?? null}
                onFieldChange={(key, value) =>
                  setCustomValues((prev) => ({ ...prev, [key]: value }))
                }
                disabled={saving}
              />
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            {t("cancel", { defaultValue: "Cancel" })}
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => void handleSave()}
            disabled={saving}
          >
            {saving
              ? t("saving", { defaultValue: "Saving…" })
              : t("save", { defaultValue: "Save" })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
