import { useEffect, useState } from "react";
import type { ContentVisibility } from "@shared/consumption";
import { api, formatApiError } from "../../app/api";
import { Button, Input, TextArea } from "../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Notice,
  SegmentedControl,
  Tag,
} from "../ui";
import type { JournalComposerContext, JournalPreferences } from "./types";

type ComposerKind = "note" | "quote" | "highlight";

export interface JournalComposerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  context?: JournalComposerContext | null;
  defaultKind?: ComposerKind;
  onSaved?: () => void;
}

export function JournalComposerDialog({
  open,
  onOpenChange,
  context = null,
  defaultKind = "note",
  onSaved,
}: JournalComposerDialogProps) {
  const [kind, setKind] = useState<ComposerKind>(defaultKind);
  const [content, setContent] = useState("");
  const [note, setNote] = useState("");
  const [tags, setTags] = useState("");
  const [visibility, setVisibility] = useState<ContentVisibility>("private");
  const [defaults, setDefaults] = useState<
    JournalPreferences["defaultVisibility"] | null
  >(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setKind(defaultKind);
    setError(null);
    let active = true;
    void api<{ data: JournalPreferences }>("/journal/preferences")
      .then((res) => {
        if (!active) return;
        setDefaults(res.data.defaultVisibility);
        setVisibility(res.data.defaultVisibility[defaultKind] ?? "private");
      })
      .catch(() => {
        if (active) setVisibility("private");
      });
    return () => {
      active = false;
    };
  }, [open, defaultKind]);

  function handleKindChange(next: ComposerKind) {
    setKind(next);
    if (defaults) {
      setVisibility(defaults[next] ?? "private");
    }
  }

  async function handleSave() {
    if (!content.trim()) {
      setError("Please enter text for your journal entry.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const tagSuffix = tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => `#${t.replace(/^#/, "")}`)
        .join(" ");
      const fullNote =
        [note.trim(), tagSuffix].filter(Boolean).join("\n\n") || null;

      await api("/journal/entries", {
        method: "POST",
        body: JSON.stringify({
          workType: context?.workType ?? null,
          workId: context?.workId ?? null,
          kind,
          content: content.trim(),
          note: fullNote,
          occurrenceId: context?.occurrenceId ?? null,
          representationId: context?.representationId ?? null,
          locator: context?.locator ?? null,
          visibility,
          workSnapshot: context?.workTitle
            ? { title: context.workTitle }
            : null,
        }),
      });
      setContent("");
      setNote("");
      setTags("");
      onOpenChange(false);
      onSaved?.();
    } catch (err) {
      setError(formatApiError(err, "Could not save journal entry."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="default">
        <DialogHeader>
          <DialogTitle>Add New Journal Entry</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <SegmentedControl
              name="journal-composer-kind"
              aria-label="Entry type"
              value={kind}
              options={[
                { value: "note", label: "Note" },
                { value: "quote", label: "Quote" },
                { value: "highlight", label: "Highlight" },
              ]}
              onChange={handleKindChange}
            />

            <FormField
              label={
                kind === "quote"
                  ? "Quote text"
                  : kind === "highlight"
                    ? "Highlighted text"
                    : "Note"
              }
              required
            >
              <TextArea
                rows={4}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={
                  kind === "quote"
                    ? "Enter a memorable quote..."
                    : kind === "highlight"
                      ? "Paste or write the highlighted passage..."
                      : "Write a new note..."
                }
              />
            </FormField>

            {kind !== "note" ? (
              <FormField label="Personal reflection (optional)">
                <TextArea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Add your thoughts..."
                />
              </FormField>
            ) : null}

            {context?.workTitle ||
            context?.editionLabel ||
            context?.locatorSummary ? (
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "var(--space-2)",
                  alignItems: "center",
                }}
              >
                {context.workTitle ? (
                  <Tag role="neutral">{context.workTitle}</Tag>
                ) : null}
                {context.editionLabel ? (
                  <Tag role="neutral">Edition: {context.editionLabel}</Tag>
                ) : null}
                {context.locatorSummary ? (
                  <span
                    style={{
                      fontSize: "var(--font-size-xs)",
                      color: "var(--color-text-muted)",
                    }}
                  >
                    {context.locatorSummary}
                  </span>
                ) : null}
              </div>
            ) : (
              <span
                style={{
                  fontSize: "var(--font-size-xs)",
                  color: "var(--color-text-muted)",
                }}
              >
                Standalone personal note (not tied to a specific work).
              </span>
            )}

            <FormField label="Tags (comma-separated)">
              <Input
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="favorite, character-arc, rewatch-note..."
              />
            </FormField>

            <FormField label="Privacy">
              <SegmentedControl
                name="journal-composer-visibility"
                aria-label="Entry visibility"
                value={visibility}
                options={[
                  { value: "app", label: "App" },
                  { value: "followers", label: "Followers" },
                  { value: "private", label: "Private" },
                ]}
                onChange={setVisibility}
              />
            </FormField>

            {error ? <Notice tone="danger">{error}</Notice> : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="subtle"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void handleSave()}
            disabled={saving}
          >
            {saving ? "Saving..." : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
