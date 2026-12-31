import { CampaignLibrary } from "../components/clubs/CampaignLibrary";
import { ClubNominations } from "../components/clubs/ClubNominations";
import { ClubReadingRoom } from "../components/clubs/ClubReadingRoom";
import {
  ClubMembersPage,
  ClubStatsPage,
} from "../components/clubs/ClubPresencePages";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { ClubContext, ClubDetail, ClubInvitePublic } from "@shared/clubs";
import type { ClubSelectionDefaults } from "@shared/club-selection";
import type { PlaybackPartySummary } from "@shared/playback-party";
import { api } from "../api";
import {
  Button,
  Checkbox,
  Select,
  Switch,
  TextField,
} from "../../components/primitives";
import {
  Badge,
  ConfirmDialog,
  FormField,
  Notice,
  StatusIndicator,
} from "../../components/ui";
import { UserIdentity } from "../../components/users";
import { EmptyState, LoadingState } from "../../components/states";
import { ClubFeed } from "../components/clubs/ClubFeed";
import { ClubShelves } from "../components/clubs/ClubShelves";
import { ClubOrdersPanel } from "../components/clubs/ClubOrdersPanel";
import { ClubWatchPartyDialog } from "../components/clubs/ClubWatchPartyDialog";
import { getClubTerminology } from "../components/clubs/club-terminology";
import { ClubContextSelect } from "../components/clubs/ClubContextBadge";
import { ClubSchedulePanel } from "../components/clubs/ClubSchedulePanel";
import { ClubDetailBackLink, ClubHeader } from "../components/clubs/ClubHeader";
import {
  ClubReadingOverview,
  ClubReadPage,
  ClubLibrary,
} from "../components/clubs/ClubReadingExperience";
import { ClubChallenges } from "../components/clubs/ClubChallenges";
import clubStyles from "../components/clubs/clubs.module.css";
import pageStyles from "./pages.module.css";

type ClubTab =
  | "overview"
  | "current-read"
  | "library"
  | "discussions"
  | "nominations"
  | "challenges"
  | "activity"
  | "members"
  | "stats"
  | "settings";

function roleLabel(role: string, t: (key: string) => string): string {
  if (role === "owner") return t("clubs:roleOwner");
  if (role === "moderator") return t("clubs:roleModerator");
  return t("clubs:roleMember");
}

export function ClubDetailPage({
  view = "overview",
}: {
  view?: ClubTab | "read" | "selection";
}) {
  const { id, readId, roundId } = useParams<{
    id: string;
    readId: string;
    roundId: string;
  }>();
  const navigate = useNavigate();
  const { t } = useTranslation("clubs");
  const [detail, setDetail] = useState<ClubDetail | null>(null);
  const [invites, setInvites] = useState<ClubInvitePublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [inviteUsername, setInviteUsername] = useState("");
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editVisibility, setEditVisibility] = useState<"private" | "public">(
    "private",
  );
  const [editContext, setEditContext] = useState<ClubContext>("general");
  const [selectionDefaults, setSelectionDefaults] =
    useState<ClubSelectionDefaults | null>(null);
  const [durationDays, setDurationDays] = useState<number | null>(null);
  const [watchParties, setWatchParties] = useState<PlaybackPartySummary[]>([]);
  const [watchPartyDialogOpen, setWatchPartyDialogOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [removeMemberTarget, setRemoveMemberTarget] = useState<string | null>(
    null,
  );
  const [federationEnabled, setFederationEnabled] = useState(false);
  const tab = view;
  const setTab = (next: ClubTab) =>
    void navigate(`/clubs/${id}${next === "overview" ? "" : `/${next}`}`);

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    setError(false);
    void api<{ data: ClubDetail }>(`/clubs/${id}`)
      .then((r) => {
        setDetail(r.data);
        setEditName(r.data.club.name);
        setEditDescription(r.data.club.description ?? "");
        setEditVisibility(r.data.club.visibility);
        setEditContext(r.data.club.context);
        setSelectionDefaults(r.data.selectionDefaults ?? null);
        setDurationDays(r.data.readDefaults?.durationDays ?? null);
        setFederationEnabled(Boolean(r.data.club.federationEnabled));
        if (r.data.isMember) {
          void api<{ data: PlaybackPartySummary[] }>(
            `/clubs/${id}/watch-parties`,
          )
            .then((wp) => setWatchParties(wp.data))
            .catch(() => setWatchParties([]));
        } else {
          setWatchParties([]);
        }
        if (r.data.canModerate) {
          void api<{ data: ClubInvitePublic[] }>(`/clubs/${id}/invites`)
            .then((inv) => setInvites(inv.data))
            .catch(() => setInvites([]));
        }
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleJoin() {
    if (!id) return;
    await api(`/clubs/${id}/join`, { method: "POST" });
    load();
  }

  async function handleLeave() {
    if (!id) return;
    await api(`/clubs/${id}/leave`, { method: "POST" });
    load();
  }

  async function handleDelete() {
    if (!id) return;
    await api(`/clubs/${id}`, { method: "DELETE" });
    void navigate("/clubs");
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !inviteUsername.trim()) return;
    await api(`/clubs/${id}/invites`, {
      method: "POST",
      body: JSON.stringify({
        profileHandle: inviteUsername.trim().replace(/^@+/, "").toLowerCase(),
      }),
    });
    setInviteUsername("");
    load();
  }

  async function handleRevokeInvite(inviteId: string) {
    if (!id) return;
    await api(`/clubs/${id}/invites/${inviteId}`, { method: "DELETE" });
    load();
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!id) return;
    await api(`/clubs/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: editName,
        description: editDescription || null,
        visibility: editVisibility,
        context: editContext,
      }),
    });
    setEditing(false);
    load();
  }

  async function handleRoleChange(
    userId: string,
    role: "moderator" | "member",
  ) {
    if (!id) return;
    await api(`/clubs/${id}/members/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    });
    load();
  }

  async function handleRemoveMember(userId: string) {
    if (!id) return;
    await api(`/clubs/${id}/members/${userId}`, { method: "DELETE" });
    load();
  }

  async function handleToggleFederation(next: boolean) {
    if (!id) return;
    setFederationEnabled(next);
    await api(`/clubs/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ federationEnabled: next }),
    });
    load();
  }

  async function handleSaveDefaults(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !selectionDefaults) return;
    await api(`/clubs/${id}/defaults`, {
      method: "PATCH",
      body: JSON.stringify({
        selection: selectionDefaults,
        reading: { durationDays },
      }),
    });
    load();
  }

  if (loading) return <LoadingState />;
  if (error || !detail || !id) {
    return (
      <EmptyState titleKey="notFound" ns="clubs" detailKey="backToClubs" />
    );
  }

  const { club, members, canEdit, canModerate, canAdmin, isMember, canJoin } =
    detail;
  if (tab === "settings" && !canModerate)
    return (
      <EmptyState titleKey="notFound" ns="clubs" detailKey="backToClubs" />
    );

  const terminology = getClubTerminology(club.context, t);
  const tabs: { key: ClubTab; label: string }[] = [
    { key: "overview", label: t("tabOverview") },
    { key: "current-read", label: terminology.currentSelectionTab },
    { key: "discussions", label: terminology.discussionRoomTitle },
    { key: "nominations", label: t("tabNominations") },
    { key: "library", label: t("tabLibrary") },
    { key: "challenges", label: t("tabChallenges") },
    { key: "members", label: t("tabMembers") },
    { key: "stats", label: t("tabStats") },
  ];

  return (
    <div className={`${pageStyles.page} ${clubStyles.clubDetailPage}`}>
      <ClubDetailBackLink />

      <ClubHeader
        club={club}
        members={members}
        onInvite={canModerate ? () => setTab("settings") : undefined}
        canJoin={canJoin}
        canAdmin={canAdmin}
        canEdit={canEdit}
        isMember={isMember}
        onJoin={() => void handleJoin()}
        onLeave={() => void handleLeave()}
        onOpenSettings={() => setTab("settings")}
        onOpenMembers={() => setTab("members")}
      />

      <nav className={clubStyles.clubTabNav} aria-label={t("clubTabs")}>
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            className={
              tab === item.key ||
              (tab === "selection" && item.key === "nominations")
                ? `${clubStyles.clubTabButton} ${clubStyles.clubTabButtonActive}`
                : clubStyles.clubTabButton
            }
            aria-current={
              tab === item.key ||
              (tab === "selection" && item.key === "nominations")
                ? "page"
                : undefined
            }
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {tab === "overview" && (
        <>
          {(canModerate || watchParties.length > 0) && isMember && (
            <section
              className={clubStyles.section}
              style={{ marginBottom: "var(--space-4)" }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "var(--space-2)",
                  flexWrap: "wrap",
                }}
              >
                <h2 className={clubStyles.sectionTitle} style={{ margin: 0 }}>
                  {t("watchPartiesTitle", { defaultValue: "Watch parties" })}
                </h2>
                {canModerate && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setWatchPartyDialogOpen(true)}
                  >
                    {t("watchPartyCreate", {
                      defaultValue: "Start or schedule a watch party",
                    })}
                  </Button>
                )}
              </div>
              {watchParties.length > 0 && (
                <ul
                  className={clubStyles.list}
                  style={{ marginTop: "var(--space-2)" }}
                >
                  {watchParties
                    .filter(
                      (wp) =>
                        wp.status === "active" || wp.status === "scheduled",
                    )
                    .slice(0, 4)
                    .map((wp) => (
                      <li key={wp.id} className={clubStyles.listItem}>
                        <div className={clubStyles.listRow}>
                          <div className={clubStyles.listRowBody}>
                            <Link
                              className={clubStyles.clubName}
                              to={`/clubs/${id}/watch-parties/${wp.id}`}
                            >
                              {wp.title}
                            </Link>
                            <div
                              style={{
                                display: "flex",
                                gap: "var(--space-2)",
                                flexWrap: "wrap",
                                alignItems: "center",
                              }}
                            >
                              <StatusIndicator
                                role={
                                  wp.status === "active" ? "success" : "info"
                                }
                                label={wp.status}
                              />
                              {wp.scheduledStartAt && (
                                <span className={pageStyles.lead}>
                                  {new Date(
                                    wp.scheduledStartAt,
                                  ).toLocaleString()}
                                </span>
                              )}
                              <Badge>{wp.goingCount} going</Badge>
                            </div>
                          </div>
                          <Link to={`/clubs/${id}/watch-parties/${wp.id}`}>
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                wp.status === "active" ? "primary" : "default"
                              }
                            >
                              {wp.status === "active"
                                ? t("watchPartyJoin", { defaultValue: "Join" })
                                : t("watchPartyView", { defaultValue: "View" })}
                            </Button>
                          </Link>
                        </div>
                      </li>
                    ))}
                </ul>
              )}
            </section>
          )}
          <ClubReadingOverview clubId={id} isMember={isMember} />
        </>
      )}
      {(tab === "current-read" || tab === "read") && (
        <ClubReadPage clubId={id} readId={readId} isMember={isMember} />
      )}
      {tab === "library" && club.context === "ttrpg" && isMember && (
        <CampaignLibrary key={id} clubId={id} />
      )}
      {tab === "library" && (
        <>
          <ClubOrdersPanel clubId={id} canManage={canModerate} />
          <ClubShelves clubId={id} canManage={canModerate} />
          <ClubLibrary clubId={id} />
        </>
      )}
      {(tab === "selection" || tab === "nominations") && (
        <ClubNominations
          clubId={id}
          roundId={roundId}
          canModerate={canModerate}
        />
      )}

      {tab === "challenges" && <ClubChallenges clubId={id} />}

      {tab === "activity" && <ClubFeed clubId={id} />}
      {tab === "discussions" && (
        <ClubReadingRoom clubId={id} isMember={isMember} />
      )}

      {tab === "members" && <ClubMembersPage clubId={id} />}
      {tab === "stats" && <ClubStatsPage clubId={id} />}
      {tab === "settings" && canEdit && (
        <div className={clubStyles.clubSettingsSection}>
          <section className={clubStyles.clubSettingsBlock}>
            <h2 className={clubStyles.clubSettingsBlockTitle}>
              {t("settingsGeneral")}
            </h2>
            {editing ? (
              <form className={pageStyles.form} onSubmit={handleSaveSettings}>
                <TextField
                  label={t("clubName")}
                  id="editClubName"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                />
                <TextField
                  label={t("description")}
                  id="editClubDescription"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                />
                <FormField label={t("visibility")} htmlFor="editClubVisibility">
                  <Select
                    id="editClubVisibility"
                    value={editVisibility}
                    onChange={(e) =>
                      setEditVisibility(e.target.value as "private" | "public")
                    }
                  >
                    <option value="private">{t("visibilityPrivate")}</option>
                    <option value="public">{t("visibilityPublic")}</option>
                  </Select>
                </FormField>
                <FormField label={t("context")} htmlFor="editClubContext">
                  <ClubContextSelect
                    id="editClubContext"
                    value={editContext}
                    onChange={setEditContext}
                  />
                </FormField>
                <Button type="submit" variant="primary">
                  {t("save")}
                </Button>
                <Button type="button" onClick={() => setEditing(false)}>
                  {t("cancel")}
                </Button>
              </form>
            ) : (
              <Button type="button" onClick={() => setEditing(true)}>
                {t("settingsEditGeneral")}
              </Button>
            )}
          </section>

          {tab === "settings" && canModerate && (
            <section className={clubStyles.clubSettingsBlock}>
              <h2>{t("settingsMembership")}</h2>
              {canModerate && (
                <>
                  <h3>{t("invite")}</h3>
                  <form className={pageStyles.form} onSubmit={handleInvite}>
                    <TextField
                      label={t("inviteUsername")}
                      id="inviteUsername"
                      value={inviteUsername}
                      onChange={(e) => setInviteUsername(e.target.value)}
                      required
                    />
                    <Button type="submit" variant="primary">
                      {t("sendInvite")}
                    </Button>
                  </form>

                  {invites.length > 0 && (
                    <>
                      <h3>{t("pendingInvites")}</h3>
                      <ul className={pageStyles.list}>
                        {invites.map((inv) => (
                          <li key={inv.id} className={pageStyles.listItem}>
                            <UserIdentity
                              user={{
                                id: inv.inviteeUserId,
                                displayName: inv.inviteeDisplayName,
                                discriminator: inv.inviteeDiscriminator ?? null,
                                profileHandle: inv.inviteeProfileHandle ?? null,
                                cosmetics: inv.inviteeCosmetics ?? null,
                              }}
                              variant="compact"
                            />
                            <Button
                              type="button"
                              onClick={() => void handleRevokeInvite(inv.id)}
                            >
                              {t("revokeInvite")}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}

              <h3>{t("members")}</h3>
              <ul className={pageStyles.list}>
                {members.map((member) => (
                  <li key={member.userId} className={pageStyles.listItem}>
                    <span>
                      <UserIdentity
                        user={{
                          id: member.userId,
                          displayName: member.displayName,
                          discriminator: member.discriminator ?? null,
                          profileHandle: member.profileHandle ?? null,
                          cosmetics: member.cosmetics ?? null,
                        }}
                        variant="compact"
                      />{" "}
                      — {roleLabel(member.role, t)}
                    </span>
                    {canAdmin && member.role !== "owner" && (
                      <span style={{ marginLeft: "var(--space-2)" }}>
                        {member.role === "member" ? (
                          <Button
                            type="button"
                            onClick={() =>
                              void handleRoleChange(member.userId, "moderator")
                            }
                          >
                            {t("promoteModerator")}
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            onClick={() =>
                              void handleRoleChange(member.userId, "member")
                            }
                          >
                            {t("demoteMember")}
                          </Button>
                        )}
                      </span>
                    )}
                    {canModerate &&
                      member.role !== "owner" &&
                      member.role !== "moderator" && (
                        <Button
                          type="button"
                          onClick={() => setRemoveMemberTarget(member.userId)}
                        >
                          {t("removeMember")}
                        </Button>
                      )}
                    {canModerate &&
                      member.role === "moderator" &&
                      !canAdmin && (
                        <Button
                          type="button"
                          onClick={() => setRemoveMemberTarget(member.userId)}
                        >
                          {t("removeMember")}
                        </Button>
                      )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={clubStyles.clubSettingsBlock}>
            <h2 className={clubStyles.clubSettingsBlockTitle}>
              {t("settingsReading")}
            </h2>
            <form className={pageStyles.form} onSubmit={handleSaveDefaults}>
              <TextField
                label={t("settingsDurationDays")}
                id="durationDays"
                type="number"
                min={1}
                max={365}
                value={durationDays ?? ""}
                onChange={(e) =>
                  setDurationDays(
                    e.target.value ? Number(e.target.value) : null,
                  )
                }
              />
              <Button type="submit">{t("save")}</Button>
            </form>
            <ClubSchedulePanel
              clubId={id}
              context={club.context}
              canModerate={canModerate}
              currentWork={detail.currentWork}
              showCurrentWork={false}
            />
          </section>

          {selectionDefaults && (
            <section className={clubStyles.clubSettingsBlock}>
              <h2 className={clubStyles.clubSettingsBlockTitle}>
                {t("settingsSelection")}
              </h2>
              <form className={pageStyles.form} onSubmit={handleSaveDefaults}>
                <TextField
                  id="nominationDays"
                  type="number"
                  min={1}
                  max={90}
                  label={t("settingsNominationDays")}
                  value={selectionDefaults.nominationDays}
                  onChange={(e) =>
                    setSelectionDefaults({
                      ...selectionDefaults,
                      nominationDays: Number(e.target.value),
                    })
                  }
                  required
                />
                <TextField
                  id="votingDays"
                  type="number"
                  min={1}
                  max={90}
                  label={t("settingsVotingDays")}
                  value={selectionDefaults.votingDays}
                  onChange={(e) =>
                    setSelectionDefaults({
                      ...selectionDefaults,
                      votingDays: Number(e.target.value),
                    })
                  }
                  required
                />
                <TextField
                  id="nominationLimit"
                  type="number"
                  min={1}
                  max={100}
                  label={t("settingsNominationLimit")}
                  value={selectionDefaults.nominationLimit}
                  onChange={(e) =>
                    setSelectionDefaults({
                      ...selectionDefaults,
                      nominationLimit: Number(e.target.value),
                    })
                  }
                  required
                />
                <FormField
                  label={t("settingsMethod")}
                  htmlFor="selectionMethod"
                >
                  <Select
                    id="selectionMethod"
                    value={selectionDefaults.method}
                    onChange={(e) => {
                      const method = e.target
                        .value as ClubSelectionDefaults["method"];
                      setSelectionDefaults({
                        ...selectionDefaults,
                        method,
                        configuration:
                          method === "random_draw"
                            ? {
                                ...selectionDefaults.configuration,
                                tieBehavior: "moderator",
                                resultVisibility: "after_completion",
                              }
                            : selectionDefaults.configuration,
                      });
                    }}
                  >
                    <option value="simple_poll">
                      {t("selectionMethod_simple_poll")}
                    </option>
                    <option value="ranked_choice">
                      {t("selectionMethod_ranked_choice")}
                    </option>
                    <option value="random_draw">
                      {t("selectionMethod_random_draw")}
                    </option>
                  </Select>
                </FormField>
                {selectionDefaults.method !== "random_draw" && (
                  <FormField
                    label={t("settingsTieBehavior")}
                    htmlFor="selectionTieBehavior"
                  >
                    <Select
                      id="selectionTieBehavior"
                      value={selectionDefaults.configuration.tieBehavior}
                      onChange={(e) =>
                        setSelectionDefaults({
                          ...selectionDefaults,
                          configuration: {
                            ...selectionDefaults.configuration,
                            tieBehavior: e.target
                              .value as ClubSelectionDefaults["configuration"]["tieBehavior"],
                          },
                        })
                      }
                    >
                      <option value="moderator">
                        {t("settingsTieModerator")}
                      </option>
                      <option value="runoff">{t("settingsTieRunoff")}</option>
                      <option value="random">{t("settingsTieRandom")}</option>
                    </Select>
                  </FormField>
                )}
                <Checkbox
                  isSelected={
                    selectionDefaults.configuration.excludePreviouslyRead
                  }
                  onChange={(checked: boolean) =>
                    setSelectionDefaults({
                      ...selectionDefaults,
                      configuration: {
                        ...selectionDefaults.configuration,
                        excludePreviouslyRead: checked,
                      },
                    })
                  }
                >
                  {t("settingsExcludeRead")}
                </Checkbox>
                {selectionDefaults.method !== "random_draw" && (
                  <FormField
                    label={t("settingsResultVisibility")}
                    htmlFor="selectionResultVisibility"
                  >
                    <Select
                      id="selectionResultVisibility"
                      value={selectionDefaults.configuration.resultVisibility}
                      onChange={(e) =>
                        setSelectionDefaults({
                          ...selectionDefaults,
                          configuration: {
                            ...selectionDefaults.configuration,
                            resultVisibility: e.target
                              .value as ClubSelectionDefaults["configuration"]["resultVisibility"],
                          },
                        })
                      }
                    >
                      <option value="after_completion">
                        {t("settingsResultsAfter")}
                      </option>
                      <option value="during_voting">
                        {t("settingsResultsDuring")}
                      </option>
                    </Select>
                  </FormField>
                )}
                <Button type="submit" variant="primary">
                  {t("save")}
                </Button>
              </form>
            </section>
          )}
          {canAdmin && (
            <section className={clubStyles.clubSettingsBlock}>
              <h2 className={clubStyles.clubSettingsBlockTitle}>
                {t("settingsFederation")}
              </h2>
              <Notice tone="info">{t("settingsFederationDisabledNote")}</Notice>
              <Switch
                isSelected={federationEnabled}
                onChange={(checked) => void handleToggleFederation(checked)}
              >
                {t("settingsFederationToggle")}
              </Switch>
            </section>
          )}
          {canAdmin && (
            <section className={clubStyles.clubSettingsBlock}>
              <h2 className={clubStyles.clubSettingsBlockTitle}>
                {t("settingsDanger")}
              </h2>
              <Button type="button" onClick={() => setConfirmDeleteOpen(true)}>
                {t("delete")}
              </Button>
            </section>
          )}
        </div>
      )}

      <ClubWatchPartyDialog
        open={watchPartyDialogOpen}
        onOpenChange={setWatchPartyDialogOpen}
        clubId={id}
        members={members}
        initialWorkSubjectType={detail.currentWork?.workSubjectType ?? null}
        initialWorkSubjectId={detail.currentWork?.workSubjectId ?? null}
        initialWorkTitle={detail.currentWork?.title ?? null}
        onCreated={() => load()}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={t("delete")}
        description={t("confirmDeleteClub")}
        confirmLabel={t("delete")}
        onConfirm={() => void handleDelete()}
      />

      <ConfirmDialog
        open={removeMemberTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveMemberTarget(null);
        }}
        title={t("removeMember")}
        description={t("confirmRemoveMember")}
        confirmLabel={t("removeMember")}
        onConfirm={() => {
          if (removeMemberTarget) {
            void handleRemoveMember(removeMemberTarget);
            setRemoveMemberTarget(null);
          }
        }}
      />
    </div>
  );
}
