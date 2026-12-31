import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { ClubMember } from "@shared/clubs";
import { api, formatApiError } from "../../api";
import {
  Button,
  Checkbox,
  Input,
  Select,
} from "../../../components/primitives";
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
} from "../../../components/ui";

interface SearchHit {
  type: string;
  id: string;
  title: string;
}

export interface ClubWatchPartyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clubId: string;
  members: ClubMember[];
  initialWorkSubjectType?: string | null;
  initialWorkSubjectId?: string | null;
  initialWorkTitle?: string | null;
  clubReadId?: string | null;
  clubOccurrenceId?: string | null;
  onCreated?: (partyId: string) => void;
}

export function ClubWatchPartyDialog({
  open,
  onOpenChange,
  clubId,
  members,
  initialWorkSubjectType,
  initialWorkSubjectId,
  initialWorkTitle,
  clubReadId,
  clubOccurrenceId,
  onCreated,
}: ClubWatchPartyDialogProps) {
  const { t } = useTranslation("clubs");
  const navigate = useNavigate();

  const isPlayableVideo =
    initialWorkSubjectType === "movie" ||
    initialWorkSubjectType === "tv_episode";

  const [workType, setWorkType] = useState<"movie" | "tv_episode">(
    initialWorkSubjectType === "tv_episode" ? "tv_episode" : "movie",
  );
  const [workId, setWorkId] = useState(
    isPlayableVideo && initialWorkSubjectId ? initialWorkSubjectId : "",
  );
  const [workLabel, setWorkLabel] = useState(
    isPlayableVideo && initialWorkTitle ? initialWorkTitle : "",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchHit[]>([]);
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<"now" | "scheduled">("now");
  const [scheduledDateTime, setScheduledDateTime] = useState("");
  const [inviteAll, setInviteAll] = useState(true);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    if (
      (initialWorkSubjectType === "movie" ||
        initialWorkSubjectType === "tv_episode") &&
      initialWorkSubjectId
    ) {
      setWorkType(initialWorkSubjectType);
      setWorkId(initialWorkSubjectId);
      setWorkLabel(initialWorkTitle ?? "");
    }
    setError("");
  }, [open, initialWorkSubjectType, initialWorkSubjectId, initialWorkTitle]);

  async function handleSearch() {
    if (!searchQuery.trim()) return;
    setError("");
    try {
      const res = await api<{
        data: {
          results: Array<{
            entityType?: string;
            type?: string;
            entityId?: string;
            id?: string;
            title?: string;
            name?: string;
          }>;
        };
      }>(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
      const hits: SearchHit[] = [];
      for (const item of res.data.results ?? []) {
        const type = item.entityType ?? item.type;
        const id = item.entityId ?? item.id;
        if ((type === "movie" || type === "tv_episode") && id) {
          hits.push({
            type,
            id,
            title: item.title ?? item.name ?? id,
          });
        }
      }
      setSearchResults(hits.slice(0, 10));
    } catch {
      setSearchResults([]);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!workId) {
      setError(
        t("watchPartySelectMediaError", {
          defaultValue: "Select a movie or TV episode first.",
        }),
      );
      return;
    }
    if (mode === "scheduled" && !scheduledDateTime) {
      setError(
        t("watchPartyScheduleTimeError", {
          defaultValue: "Choose a future start date and time.",
        }),
      );
      return;
    }

    setBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        mediaKind: "video",
        workSubjectType: workType,
        workSubjectId: workId,
        title: title.trim() || undefined,
        clubReadId: clubReadId ?? undefined,
        clubOccurrenceId: clubOccurrenceId ?? undefined,
        inviteAllClubMembers: inviteAll,
        inviteUserIds: inviteAll ? undefined : selectedUserIds,
      };
      if (mode === "scheduled") {
        payload.scheduledStartAt = new Date(scheduledDateTime).toISOString();
      }
      const res = await api<{ data: { id: string } }>(
        `/clubs/${clubId}/watch-parties`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
      onOpenChange(false);
      onCreated?.(res.data.id);
      if (mode === "now") {
        void navigate(`/clubs/${clubId}/watch-parties/${res.data.id}`);
      }
    } catch (err) {
      setError(
        formatApiError(
          err,
          t("watchPartyCreateError", {
            defaultValue: "Could not create watch party.",
          }),
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-label={t("watchPartyCreate", { defaultValue: "Watch Party" })}
      >
        <DialogHeader>
          <DialogTitle>
            {t("watchPartyCreate", {
              defaultValue: "Start or schedule a watch party",
            })}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)}>
          <DialogBody>
            <div style={{ display: "grid", gap: "var(--space-3)" }}>
              {error && <Notice tone="danger">{error}</Notice>}

              <SegmentedControl
                name="watchPartyTiming"
                aria-label={t("watchPartyTiming", {
                  defaultValue: "Party timing",
                })}
                value={mode}
                onChange={(v) => setMode(v as "now" | "scheduled")}
                options={[
                  {
                    value: "now",
                    label: t("watchPartyStartNow", {
                      defaultValue: "Start now",
                    }),
                  },
                  {
                    value: "scheduled",
                    label: t("watchPartyScheduleLater", {
                      defaultValue: "Schedule for later",
                    }),
                  },
                ]}
              />

              {mode === "scheduled" && (
                <FormField
                  label={t("watchPartyStartTime", {
                    defaultValue: "Scheduled start time",
                  })}
                  htmlFor="watch-party-start-at"
                >
                  <Input
                    id="watch-party-start-at"
                    type="datetime-local"
                    value={scheduledDateTime}
                    onChange={(e) => setScheduledDateTime(e.target.value)}
                    required
                  />
                </FormField>
              )}

              {workId ? (
                <Notice tone="info">
                  {t("watchPartySelectedMedia", {
                    defaultValue: "Selected:",
                  })}{" "}
                  <strong>{workLabel || workId}</strong>{" "}
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setWorkId("");
                      setWorkLabel("");
                    }}
                  >
                    {t("change", { defaultValue: "Change" })}
                  </Button>
                </Notice>
              ) : (
                <div style={{ display: "grid", gap: "var(--space-2)" }}>
                  <div
                    style={{
                      display: "flex",
                      gap: "var(--space-2)",
                      alignItems: "flex-end",
                    }}
                  >
                    <FormField
                      label={t("watchPartyFindMedia", {
                        defaultValue: "Find a movie or episode",
                      })}
                      htmlFor="watch-party-search"
                    >
                      <Input
                        id="watch-party-search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={t("watchPartySearchPlaceholder", {
                          defaultValue: "Search movies or episodes...",
                        })}
                      />
                    </FormField>
                    <Button type="button" onClick={() => void handleSearch()}>
                      {t("search", { defaultValue: "Search" })}
                    </Button>
                  </div>
                  {searchResults.length > 0 && (
                    <Select
                      aria-label={t("watchPartySelectResult", {
                        defaultValue: "Choose media",
                      })}
                      value={workId}
                      onChange={(e) => {
                        const hit = searchResults.find(
                          (r) => r.id === e.target.value,
                        );
                        if (hit) {
                          setWorkType(hit.type as "movie" | "tv_episode");
                          setWorkId(hit.id);
                          setWorkLabel(hit.title);
                        }
                      }}
                    >
                      <option value="">
                        {t("watchPartyChooseOption", {
                          defaultValue: "Select a title...",
                        })}
                      </option>
                      {searchResults.map((hit) => (
                        <option key={`${hit.type}:${hit.id}`} value={hit.id}>
                          {hit.title} (
                          {hit.type === "movie" ? "Movie" : "Episode"})
                        </option>
                      ))}
                    </Select>
                  )}
                </div>
              )}

              <FormField
                label={t("watchPartyTitle", {
                  defaultValue: "Party title (optional)",
                })}
                htmlFor="watch-party-title"
              >
                <Input
                  id="watch-party-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={workLabel || undefined}
                />
              </FormField>

              <Checkbox isSelected={inviteAll} onChange={setInviteAll}>
                {t("watchPartyInviteAll", {
                  defaultValue: "Invite all current club members",
                })}
              </Checkbox>

              {!inviteAll && members.length > 0 && (
                <div
                  style={{
                    display: "grid",
                    gap: "var(--space-1)",
                    maxHeight: "10rem",
                    overflowY: "auto",
                  }}
                >
                  {members.map((member) => (
                    <Checkbox
                      key={member.userId}
                      isSelected={selectedUserIds.includes(member.userId)}
                      onChange={(checked: boolean) => {
                        setSelectedUserIds((prev) =>
                          checked
                            ? [...prev, member.userId]
                            : prev.filter((id) => id !== member.userId),
                        );
                      }}
                    >
                      {member.displayName}
                      {member.discriminator ? ` #${member.discriminator}` : ""}
                    </Checkbox>
                  ))}
                </div>
              )}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              onClick={() => onOpenChange(false)}
              disabled={busy}
            >
              {t("cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !workId}>
              {mode === "now"
                ? t("watchPartyStartAction", { defaultValue: "Start party" })
                : t("watchPartyScheduleAction", {
                    defaultValue: "Schedule party",
                  })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
