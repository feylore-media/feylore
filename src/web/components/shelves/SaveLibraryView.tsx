import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import type { ShelfExpression } from "@shared/shelf-expression";
import type { ShelfScopeId } from "@shared/shelf-scopes";
import type { ShelfSortLevel } from "@shared/shelf-sort";
import { Button, Input, Select } from "../primitives";
import { FormField } from "../ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/Dialog";
import { api } from "../../app/api";

export function SaveLibraryView({
  scope,
  expression,
  sortLevels,
  disabled = false,
  unsupportedFilters = [],
}: {
  scope: ShelfScopeId;
  expression: ShelfExpression;
  sortLevels: ShelfSortLevel[];
  disabled?: boolean;
  unsupportedFilters?: string[];
}) {
  const { t } = useTranslation("shelves");
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"snapshot" | "dynamic">("dynamic");
  const [total, setTotal] = useState<number | null>(null);
  const [sample, setSample] = useState<
    Array<{ subjectType: string; title: string | null }>
  >([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function preview() {
    setError(null);
    try {
      const result = await api<{
        data: {
          total: number;
          sample: Array<{ subjectType: string; title: string | null }>;
        };
      }>("/shelves/view-preview", {
        method: "POST",
        body: JSON.stringify({
          name: name || "Saved view",
          scope,
          expression,
          sortLevels,
          mode,
        }),
      });
      setTotal(result.data.total);
      setSample(result.data.sample);
    } catch {
      setError(t("saveViewInvalid"));
      setTotal(null);
    }
  }

  async function save() {
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api<{ data: { id: string } }>("/shelves/from-view", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          scope,
          expression,
          sortLevels,
          mode,
          visibility: "private",
        }),
      });
      navigate(`/shelves/${result.data.id}`);
    } catch {
      setError(t("saveViewFailed"));
    } finally {
      setSaving(false);
    }
  }

  const hasUnsupported = unsupportedFilters.length > 0;

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) void preview();
        }}
      >
        <DialogTrigger asChild>
          <Button
            type="button"
            disabled={disabled}
            onClick={() => setTotal(null)}
          >
            {t("saveView")}
          </Button>
        </DialogTrigger>
        <DialogContent aria-label={t("saveViewTitle")}>
          <DialogHeader>
            <DialogTitle>{t("saveViewTitle")}</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            {t("saveViewUnifiedDescription", {
              defaultValue:
                "Create a shelf from this view. You can add, change, or remove membership rules anytime.",
            })}
          </DialogDescription>
          <DialogBody>
            {hasUnsupported && (
              <p role="status">
                {t("saveViewUnsupportedNote", {
                  filters: unsupportedFilters.join(", "),
                  defaultValue: `Note: ${unsupportedFilters.join(", ")} cannot be represented in automatic shelf rules and will be omitted.`,
                })}
              </p>
            )}
            <FormField label={t("saveViewName")} htmlFor="save-view-name">
              <Input
                id="save-view-name"
                value={name}
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
              />
            </FormField>
            <FormField
              label={t("saveViewMembership")}
              htmlFor="save-view-mode"
            >
              <Select
                id="save-view-mode"
                value={mode}
                onChange={(event) => setMode(event.target.value as typeof mode)}
              >
                <option value="dynamic">
                  {t("saveViewKeepUpdated", {
                    defaultValue: "Keep filters updated (automatic membership)",
                  })}
                </option>
                <option value="snapshot">
                  {t("saveViewSnapshotResults", {
                    defaultValue: "Save current results (manual membership)",
                  })}
                </option>
              </Select>
            </FormField>
            <p>
              {total === null
                ? t("saveViewPreviewing")
                : t("saveViewMatches", { count: total })}
            </p>
            {sample.length > 0 && (
              <ul aria-label={t("saveViewPreviewLabel")}>
                {sample.map((item, index) => (
                  <li key={`${item.subjectType}-${index}`}>
                    {item.title ?? item.subjectType}
                  </li>
                ))}
              </ul>
            )}
            {error && <p role="alert">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="primary"
              disabled={saving || !name.trim() || total === null}
              onClick={() => void save()}
            >
              {saving ? t("saving") : t("saveShelf")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {disabled && (
        <p role="status">
          {t("saveViewSearchUnavailable", {
            defaultValue:
              "Clear full-text search before saving; saved rules cannot yet preserve all search matches.",
          })}
        </p>
      )}
    </>
  );
}
