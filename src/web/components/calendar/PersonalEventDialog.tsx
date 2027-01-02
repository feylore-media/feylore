import { useState } from "react";
import {
  CALENDAR_COLOR_TOKENS,
  RECURRENCE_FREQS,
  type CalendarColorToken,
  type RecurrenceFreq,
  type RecurrenceRule,
} from "@shared/calendar";
import { zonedWallTimeToUtc } from "@shared/timezone";
import { Button, Input, Switch, TextArea } from "../primitives";
import {
  DatePicker,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  SelectField,
  TimeField,
  ToggleChip,
} from "../ui";
import { api } from "../../app/api";
import { todayIso } from "../../lib/dates";
import styles from "./calendar.module.css";

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function PersonalEventDialog({
  open,
  onOpenChange,
  defaultDate,
  timeZone = "UTC",
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultDate?: string;
  timeZone?: string;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [allDay, setAllDay] = useState(false);
  const [startDate, setStartDate] = useState(defaultDate ?? todayIso());
  const [endDate, setEndDate] = useState(defaultDate ?? todayIso());
  const [startTime, setStartTime] = useState("19:00");
  const [endTime, setEndTime] = useState("20:00");
  const [colorToken, setColorToken] = useState<CalendarColorToken>("personal");
  const [recurrenceFreq, setRecurrenceFreq] = useState<"none" | RecurrenceFreq>(
    "none",
  );
  const [interval, setInterval] = useState("1");
  const [byWeekday, setByWeekday] = useState<number[]>([]);
  const [until, setUntil] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError("Title is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const recurrenceRule: RecurrenceRule | null =
        recurrenceFreq === "none"
          ? null
          : {
              freq: recurrenceFreq,
              interval: Math.max(1, Number.parseInt(interval, 10) || 1),
              ...(recurrenceFreq === "weekly" && byWeekday.length > 0
                ? { byWeekday }
                : {}),
              ...(until ? { until } : {}),
            };

      const payload = allDay
        ? {
            title: title.trim(),
            description: description.trim() || null,
            allDay: true,
            allDayStart: startDate,
            allDayEnd: endDate >= startDate ? endDate : startDate,
            timezone: timeZone,
            colorToken,
            recurrenceRule,
          }
        : {
            title: title.trim(),
            description: description.trim() || null,
            allDay: false,
            startsAt: zonedWallTimeToUtc(
              startDate,
              startTime,
              timeZone,
            ).toISOString(),
            endsAt: zonedWallTimeToUtc(
              endDate >= startDate ? endDate : startDate,
              endTime,
              timeZone,
            ).toISOString(),
            timezone: timeZone,
            colorToken,
            recurrenceRule,
          };

      await api("/calendar/personal-events", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setTitle("");
      setDescription("");
      setRecurrenceFreq("none");
      setByWeekday([]);
      setUntil(null);
      onSaved();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save event");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="default">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New personal event</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className={styles.modalFields}>
              <FormField label="Title" required>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Reading night, cinema trip, album listen..."
                  autoFocus
                />
              </FormField>

              <Switch isSelected={allDay} onChange={setAllDay}>
                All-day event
              </Switch>

              <div className={styles.modalRow}>
                <DatePicker
                  label="Start date"
                  value={startDate}
                  onChange={(v) => {
                    if (v) {
                      setStartDate(v);
                      if (endDate < v) setEndDate(v);
                    }
                  }}
                />
                {!allDay && (
                  <TimeField
                    label="Start time"
                    value={startTime}
                    onChange={(v) => v && setStartTime(v)}
                  />
                )}
              </div>

              <div className={styles.modalRow}>
                <DatePicker
                  label="End date"
                  value={endDate}
                  onChange={(v) => v && setEndDate(v)}
                />
                {!allDay && (
                  <TimeField
                    label="End time"
                    value={endTime}
                    onChange={(v) => v && setEndTime(v)}
                  />
                )}
              </div>

              <div className={styles.modalRow}>
                <SelectField
                  label="Repeat"
                  selectedKey={recurrenceFreq}
                  onSelectionChange={(v) =>
                    setRecurrenceFreq(String(v) as "none" | RecurrenceFreq)
                  }
                  options={[
                    { id: "none", label: "Does not repeat" },
                    ...RECURRENCE_FREQS.map((f) => ({
                      id: f,
                      label: f[0]!.toUpperCase() + f.slice(1),
                    })),
                  ]}
                />
                {recurrenceFreq !== "none" && (
                  <FormField label="Every">
                    <Input
                      type="number"
                      min={1}
                      max={99}
                      value={interval}
                      onChange={(e) => setInterval(e.target.value)}
                    />
                  </FormField>
                )}
              </div>

              {recurrenceFreq === "weekly" && (
                <div className={styles.filterGroup}>
                  {WEEKDAY_LABELS.map((lbl, idx) => (
                    <ToggleChip
                      key={lbl}
                      isSelected={byWeekday.includes(idx)}
                      onChange={(sel) =>
                        setByWeekday((prev) =>
                          sel ? [...prev, idx] : prev.filter((d) => d !== idx),
                        )
                      }
                    >
                      {lbl}
                    </ToggleChip>
                  ))}
                </div>
              )}

              {recurrenceFreq !== "none" && (
                <DatePicker
                  label="Repeat until (optional)"
                  value={until}
                  onChange={setUntil}
                />
              )}

              <SelectField
                label="Category color"
                selectedKey={colorToken}
                onSelectionChange={(v) =>
                  setColorToken(String(v) as CalendarColorToken)
                }
                options={CALENDAR_COLOR_TOKENS.map((c) => ({
                  id: c,
                  label: c[0]!.toUpperCase() + c.slice(1),
                }))}
              />

              <FormField label="Notes (optional)">
                <TextArea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                />
              </FormField>

              {error && <p className={styles.modalError}>{error}</p>}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="default"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save event"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
