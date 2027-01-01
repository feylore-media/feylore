import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  ConversationMessagePublic,
  ConversationSummaryPublic,
} from "@shared/messaging";
import type { SocialUserDiscoveryItem } from "@shared/social";
import { api } from "../api";
import { useAuth } from "../auth-context";
import { useRealtimeOptional } from "../../realtime/RealtimeProvider";
import { Button, Checkbox, Input } from "../../components/primitives";
import { EmptyState } from "../../components/states";
import {
  Badge,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmojiPickerPopover,
  Tab,
  TabList,
  Tabs,
} from "../../components/ui";
import { MentionText, MentionTextArea } from "../../components/mentions";
import { UserIdentity } from "../../components/users";
import socialStyles from "./social/social.module.css";

export function MessagesPage() {
  const { t } = useTranslation("common");
  const { user } = useAuth();
  const realtime = useRealtimeOptional();
  const navigate = useNavigate();
  const { conversationId } = useParams<{ conversationId?: string }>();

  const [tab, setTab] = useState<"inbox" | "requests">("inbox");
  const [conversations, setConversations] = useState<
    ConversationSummaryPublic[]
  >([]);
  const [messages, setMessages] = useState<ConversationMessagePublic[]>([]);
  const [draft, setDraft] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<ConversationMessagePublic | null>(
    null,
  );

  // New conversation / group dialog
  const [newOpen, setNewOpen] = useState(false);
  const [peopleQuery, setPeopleQuery] = useState("");
  const [people, setPeople] = useState<SocialUserDiscoveryItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState("");
  const [creating, setCreating] = useState(false);

  // Expand to Club state
  const [expanding, setExpanding] = useState(false);

  const loadConversations = useCallback(async () => {
    const res = await api<{ data: ConversationSummaryPublic[] }>(
      `/conversations?requestsOnly=${tab === "requests" ? "true" : "false"}`,
    );
    setConversations(res.data);
  }, [tab]);

  const loadMessages = useCallback(async (cid: string, q?: string) => {
    const path = q?.trim()
      ? `/conversations/${encodeURIComponent(cid)}/search?q=${encodeURIComponent(q.trim())}`
      : `/conversations/${encodeURIComponent(cid)}/messages?limit=50`;
    const res = await api<{ data: ConversationMessagePublic[] }>(path);
    setMessages(res.data);
    if (!q?.trim() && res.data.length > 0) {
      const latestId = res.data[res.data.length - 1]?.id;
      if (latestId) {
        void api(`/conversations/${encodeURIComponent(cid)}/read`, {
          method: "POST",
          body: JSON.stringify({ messageId: latestId }),
        })
          .then(() => {
            setConversations((prev) =>
              prev.map((c) => (c.id === cid ? { ...c, unreadCount: 0 } : c)),
            );
          })
          .catch(() => {});
      }
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      setReplyTo(null);
      return;
    }
    void loadMessages(conversationId, searchQuery);
  }, [conversationId, searchQuery, loadMessages]);

  useEffect(() => {
    if (!realtime) return;
    return realtime.subscribe("messaging", (ev) => {
      void loadConversations();
      if (conversationId && ev.entityId === conversationId) {
        void loadMessages(conversationId, searchQuery);
      }
    });
  }, [realtime, conversationId, searchQuery, loadConversations, loadMessages]);

  useEffect(() => {
    if (!newOpen) return;
    let live = true;
    void api<{ data: SocialUserDiscoveryItem[] }>(
      `/social/discover?q=${encodeURIComponent(peopleQuery)}&limit=20`,
    )
      .then((res) => {
        if (live) setPeople(res.data);
      })
      .catch(() => {
        if (live) setPeople([]);
      });
    return () => {
      live = false;
    };
  }, [newOpen, peopleQuery]);

  const activeConv = conversations.find((c) => c.id === conversationId) ?? null;

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!conversationId || !draft.trim() || sending) return;
    setSending(true);
    try {
      const res = await api<{ data: ConversationMessagePublic }>(
        `/conversations/${encodeURIComponent(conversationId)}/messages`,
        {
          method: "POST",
          body: JSON.stringify({
            body: draft.trim(),
            spoilerProtected: spoiler,
            replyToMessageId: replyTo?.id,
          }),
        },
      );
      setMessages((prev) =>
        prev.some((m) => m.id === res.data.id) ? prev : [...prev, res.data],
      );
      setDraft("");
      setSpoiler(false);
      setReplyTo(null);
      await loadConversations();
    } finally {
      setSending(false);
    }
  }

  async function handleReact(messageId: string, emoji: string) {
    if (!conversationId) return;
    await api(
      `/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/reactions`,
      { method: "POST", body: JSON.stringify({ emoji }) },
    );
    await loadMessages(conversationId, searchQuery);
  }

  async function handleRequestResponse(cid: string, accept: boolean) {
    await api(`/conversations/${encodeURIComponent(cid)}/request`, {
      method: "POST",
      body: JSON.stringify({ accept }),
    });
    await loadConversations();
    if (accept) navigate(`/social/messages/${cid}`);
  }

  async function handleCreateConversation(e: React.FormEvent) {
    e.preventDefault();
    if (selectedIds.length === 0 || creating) return;
    setCreating(true);
    try {
      if (selectedIds.length === 1 && !groupTitle.trim()) {
        const res = await api<{ data: { id: string } }>(
          "/conversations/direct",
          {
            method: "POST",
            body: JSON.stringify({ targetUserId: selectedIds[0] }),
          },
        );
        setNewOpen(false);
        setSelectedIds([]);
        setGroupTitle("");
        await loadConversations();
        navigate(`/social/messages/${res.data.id}`);
      } else {
        const res = await api<{ data: { id: string } }>(
          "/conversations/group",
          {
            method: "POST",
            body: JSON.stringify({
              title: groupTitle.trim() || "Group Conversation",
              participantUserIds: selectedIds,
            }),
          },
        );
        setNewOpen(false);
        setSelectedIds([]);
        setGroupTitle("");
        await loadConversations();
        navigate(`/social/messages/${res.data.id}`);
      }
    } finally {
      setCreating(false);
    }
  }

  async function handleExpandToClub() {
    if (!activeConv || expanding) return;
    setExpanding(true);
    try {
      const clubRes = await api<{ data: { id: string } }>("/clubs", {
        method: "POST",
        body: JSON.stringify({
          name: activeConv.title || "Shared Reading Club",
          visibility: "private",
        }),
      });
      await api(
        `/conversations/${encodeURIComponent(activeConv.id)}/experiences`,
        {
          method: "POST",
          body: JSON.stringify({
            experienceKind: "club",
            experienceId: clubRes.data.id,
          }),
        },
      );
      navigate(`/clubs/${clubRes.data.id}`);
    } finally {
      setExpanding(false);
    }
  }

  function conversationLabel(conv: ConversationSummaryPublic): string {
    if (conv.title) return conv.title;
    const others = conv.participants.filter((p) => p.userId !== user?.id);
    if (others.length === 0) return "Conversation";
    return others.map((o) => o.displayName).join(", ");
  }

  return (
    <main className={socialStyles.messagesWorkspace}>
      <header className={socialStyles.header}>
        <div>
          <h1 className={socialStyles.title}>
            {t("messages", { defaultValue: "Messages" })}
          </h1>
          <p className={socialStyles.subtitle}>
            {t("messagesSubtitle", {
              defaultValue:
                "Direct conversations, group chats, polls, and shared Club planning.",
            })}
          </p>
        </div>
        <div className={socialStyles.headerActions}>
          <Button variant="primary" onPress={() => setNewOpen(true)}>
            {t("newConversation", { defaultValue: "+ New Conversation" })}
          </Button>
        </div>
      </header>

      <div className={socialStyles.messagesShell}>
        <aside
          className={`${socialStyles.convSidebar} ${conversationId ? socialStyles.hideOnMobile : ""}`}
        >
          <Tabs
            selectedKey={tab}
            onSelectionChange={(k) =>
              setTab(k === "requests" ? "requests" : "inbox")
            }
          >
            <TabList aria-label={t("messages", { defaultValue: "Messages" })}>
              <Tab id="inbox">{t("inbox", { defaultValue: "Inbox" })}</Tab>
              <Tab id="requests">
                {t("requests", { defaultValue: "Requests" })}
              </Tab>
            </TabList>
          </Tabs>

          {conversations.length === 0 ? (
            <EmptyState
              title={
                tab === "requests"
                  ? t("noRequests", { defaultValue: "No message requests" })
                  : t("noConversations", {
                      defaultValue: "No conversations yet",
                    })
              }
            />
          ) : (
            <ul className={socialStyles.convList}>
              {conversations.map((conv) => (
                <li key={conv.id}>
                  <Link
                    to={`/social/messages/${conv.id}`}
                    className={`${socialStyles.convItem} ${
                      conv.id === conversationId
                        ? socialStyles.convItemActive
                        : ""
                    }`}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "var(--space-2)",
                      }}
                    >
                      <strong>{conversationLabel(conv)}</strong>
                      {conv.unreadCount > 0 && (
                        <Badge>{conv.unreadCount}</Badge>
                      )}
                    </div>
                    {conv.lastMessagePreview && (
                      <span className={socialStyles.railItemSub}>
                        {conv.lastMessagePreview}
                      </span>
                    )}
                  </Link>
                  {tab === "requests" && (
                    <div
                      style={{
                        display: "flex",
                        gap: "var(--space-2)",
                        marginTop: "var(--space-1)",
                      }}
                    >
                      <Button
                        variant="primary"
                        onPress={() =>
                          void handleRequestResponse(conv.id, true)
                        }
                      >
                        {t("accept", { defaultValue: "Accept" })}
                      </Button>
                      <Button
                        onPress={() =>
                          void handleRequestResponse(conv.id, false)
                        }
                      >
                        {t("decline", { defaultValue: "Decline" })}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section
          className={`${socialStyles.threadPane} ${!conversationId ? socialStyles.hideOnMobile : ""}`}
        >
          {!conversationId || !activeConv ? (
            <EmptyState
              title={t("selectConversation", {
                defaultValue: "Select a conversation",
              })}
              detail={t("selectConversationHint", {
                defaultValue:
                  "Choose a conversation from the sidebar or start a new chat.",
              })}
            />
          ) : (
            <>
              <div className={socialStyles.threadHeader}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "var(--space-2)",
                  }}
                >
                  <span className={socialStyles.mobileBackBtn}>
                    <Button
                      variant="subtle"
                      onPress={() => navigate("/social/messages")}
                    >
                      ← {t("back", { defaultValue: "Back" })}
                    </Button>
                  </span>
                  <h2 style={{ margin: 0 }}>{conversationLabel(activeConv)}</h2>
                </div>
                <div
                  style={{
                    display: "flex",
                    gap: "var(--space-2)",
                    alignItems: "center",
                    flexWrap: "wrap",
                  }}
                >
                  {activeConv.kind === "group" && (
                    <Button
                      variant="default"
                      disabled={expanding}
                      onPress={() => void handleExpandToClub()}
                    >
                      {t("expandToClub", { defaultValue: "Expand to Club" })}
                    </Button>
                  )}
                  <Input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t("searchMessages", {
                      defaultValue: "Search messages…",
                    })}
                    aria-label={t("searchMessages", {
                      defaultValue: "Search messages",
                    })}
                  />
                </div>
              </div>

              <ul className={socialStyles.messageList}>
                {messages.map((m) => (
                  <li key={m.id} className={socialStyles.messageCard}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "var(--space-2)",
                      }}
                    >
                      <UserIdentity
                        user={{
                          id: m.senderUserId,
                          displayName: m.senderDisplayName,
                          discriminator: m.senderDiscriminator,
                          profileHandle: m.senderProfileHandle,
                          avatarUrl: m.senderAvatarUrl,
                          cosmetics: m.senderCosmetics,
                        }}
                        variant="compact"
                      />
                      <span className={socialStyles.timestamp}>
                        {new Date(m.createdAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <div>
                      {m.deletedAt ? (
                        <em className={socialStyles.subtitle}>
                          Message deleted
                        </em>
                      ) : m.blockedByViewer ? (
                        <em className={socialStyles.subtitle}>
                          Message from blocked user hidden
                        </em>
                      ) : (
                        <MentionText text={m.body} mentions={m.mentions} />
                      )}
                    </div>
                    {!m.deletedAt && !m.blockedByViewer && (
                      <div
                        style={{
                          display: "flex",
                          gap: "var(--space-1)",
                          alignItems: "center",
                          flexWrap: "wrap",
                        }}
                      >
                        {m.reactions.map((rx) => (
                          <Button
                            key={rx.emoji}
                            variant="subtle"
                            onPress={() => void handleReact(m.id, rx.emoji)}
                          >
                            {rx.emoji} {rx.count}
                          </Button>
                        ))}
                        <EmojiPickerPopover
                          label="+"
                          ariaLabel="Add reaction"
                          onSelect={(emoji) => void handleReact(m.id, emoji)}
                        />
                        <Button variant="subtle" onPress={() => setReplyTo(m)}>
                          {t("reply", { defaultValue: "Reply" })}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>

              <form
                onSubmit={(e) => void handleSend(e)}
                className={socialStyles.composerForm}
              >
                {replyTo && (
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      fontSize: "var(--font-size-xs)",
                      color: "var(--color-text-muted)",
                    }}
                  >
                    <span>
                      Replying to {replyTo.senderDisplayName}:{" "}
                      {replyTo.body.slice(0, 60)}
                    </span>
                    <Button variant="subtle" onPress={() => setReplyTo(null)}>
                      ×
                    </Button>
                  </div>
                )}
                <MentionTextArea
                  contextType="conversation"
                  contextId={conversationId}
                  value={draft}
                  onChange={setDraft}
                  placeholder={t("writeMessage", {
                    defaultValue: "Write a message…",
                  })}
                  rows={3}
                />
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <Checkbox isSelected={spoiler} onChange={setSpoiler}>
                    {t("markSpoiler", { defaultValue: "Spoiler" })}
                  </Checkbox>
                  <Button type="submit" variant="primary" disabled={sending}>
                    {t("send", { defaultValue: "Send" })}
                  </Button>
                </div>
              </form>
            </>
          )}
        </section>
      </div>

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <form onSubmit={(e) => void handleCreateConversation(e)}>
            <DialogHeader>
              <DialogTitle>
                {t("newConversationTitle", {
                  defaultValue: "Start a conversation",
                })}
              </DialogTitle>
            </DialogHeader>
            <DialogBody>
              <div style={{ display: "grid", gap: "var(--space-3)" }}>
                <Input
                  type="search"
                  value={peopleQuery}
                  onChange={(e) => setPeopleQuery(e.target.value)}
                  placeholder={t("searchPeople", {
                    defaultValue: "Search people…",
                  })}
                />
                {selectedIds.length > 1 && (
                  <Input
                    value={groupTitle}
                    onChange={(e) => setGroupTitle(e.target.value)}
                    placeholder={t("groupTitlePlaceholder", {
                      defaultValue: "Group name (e.g. Sci-Fi Buddy Read)",
                    })}
                  />
                )}
                <ul className={socialStyles.railList}>
                  {(() => {
                    const nameCounts = new Map<string, number>();
                    for (const entry of people) {
                      const key = entry.user.displayName.trim().toLowerCase();
                      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
                    }
                    return people.map((p) => {
                      const checked = selectedIds.includes(p.user.id);
                      const showDisc =
                        (nameCounts.get(
                          p.user.displayName.trim().toLowerCase(),
                        ) ?? 0) > 1;
                      return (
                        <li key={p.user.id} className={socialStyles.railItem}>
                          <UserIdentity
                            user={p.user}
                            variant="compact"
                            showDiscriminator={showDisc}
                          />
                          <Checkbox
                            isSelected={checked}
                            onChange={(next) =>
                              setSelectedIds((prev) =>
                                next
                                  ? [...prev, p.user.id]
                                  : prev.filter((id) => id !== p.user.id),
                              )
                            }
                          >
                            {checked ? "Selected" : "Select"}
                          </Checkbox>
                        </li>
                      );
                    });
                  })()}
                </ul>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button variant="default" onPress={() => setNewOpen(false)}>
                {t("cancel", { defaultValue: "Cancel" })}
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={selectedIds.length === 0 || creating}
              >
                {selectedIds.length > 1
                  ? t("createGroup", { defaultValue: "Create Group" })
                  : t("startChat", { defaultValue: "Start Chat" })}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </main>
  );
}
