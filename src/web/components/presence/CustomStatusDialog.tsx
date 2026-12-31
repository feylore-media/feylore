import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePresenceStream } from "../../presence/presence-stream-context";
import { Button, Input, Select } from "../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmojiPickerPopover,
  FormField,
} from "../ui";

const EXPIRY_OPTIONS = [
  { value: "", label: "Don't clear" },
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "240", label: "4 hours" },
  { value: "1440", label: "Today (24 hours)" },
] as const;

export interface CustomStatusDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CustomStatusDialog({
  open,
  onOpenChange,
}: CustomStatusDialogProps) {
  const { t } = useTranslation("common");
  const presenceStream = usePresenceStream();
  const current = presenceStream?.selfSnapshot?.customStatus ?? null;

  const [emoji, setEmoji] = useState(current?.emoji ?? "");
  const [text, setText] = useState(current?.text ?? "");
  const [expiresInMinutes, setExpiresInMinutes] = useState<string>("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEmoji(current?.emoji ?? "");
    setText(current?.text ?? "");
    setExpiresInMinutes("");
  }, [open, current?.emoji, current?.text]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!presenceStream || saving) return;
    const trimmed = text.trim();
    setSaving(true);
    try {
      if (!trimmed) {
        await presenceStream.updateStatus({ customStatus: null });
      } else {
        await presenceStream.updateStatus({
          customStatus: {
            text: trimmed,
            emoji: emoji.trim() || null,
            expiresInMinutes: expiresInMinutes
              ? Number(expiresInMinutes)
              : undefined,
          },
        });
      }
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleClear() {
    if (!presenceStream || saving) return;
    setSaving(true);
    try {
      await presenceStream.updateStatus({ customStatus: null });
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("setCustomStatus", { defaultValue: "Set a custom status" })}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void handleSave(e)}>
          <DialogBody>
            <FormField
              label={t("statusMessage", { defaultValue: "What's happening?" })}
              htmlFor="custom-status-text"
            >
              <div
                style={{
                  display: "flex",
                  gap: "var(--space-2)",
                  alignItems: "center",
                }}
              >
                <EmojiPickerPopover
                  label={emoji || "😀"}
                  ariaLabel={t("chooseStatusEmoji", {
                    defaultValue: "Choose status emoji",
                  })}
                  onSelect={(picked) => setEmoji(picked)}
                />
                <Input
                  id="custom-status-text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={120}
                  placeholder={t("customStatusPlaceholder", {
                    defaultValue: "Reading by the window…",
                  })}
                />
              </div>
            </FormField>

            <FormField
              label={t("clearAfter", { defaultValue: "Clear after" })}
              htmlFor="custom-status-expiry"
            >
              <Select
                id="custom-status-expiry"
                value={expiresInMinutes}
                onChange={(e) => setExpiresInMinutes(e.target.value)}
              >
                {EXPIRY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </FormField>
          </DialogBody>
          <DialogFooter>
            {current && (
              <Button
                type="button"
                disabled={saving}
                onClick={() => void handleClear()}
              >
                {t("clearStatus", { defaultValue: "Clear status" })}
              </Button>
            )}
            <Button
              type="button"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              {t("cancel", { defaultValue: "Cancel" })}
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {t("save", { defaultValue: "Save" })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
