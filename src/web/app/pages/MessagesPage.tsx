import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  ConversationMessagePublic,
  ConversationSummaryPublic,
} from "@shared/messaging";
import { api } from "../api";
import { useAuth } from "../auth-context";
import { useRealtimeOptional } from "../../realtime/RealtimeProvider";
import { Button, Input } from "../../components/primitives";
import { EmptyState } from "../../components/states";
import {
  Badge,
  EmojiPickerPopover,
  SplitView,
  Tab,
  TabList,
  Tabs,
} from "../../components/ui";
import { MentionText, MentionTextArea } from "../../components/mentions";
import { UserIdentity } from "../../components/users";
import styles from "./pages.module.css";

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
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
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
          }),
        },
      );
      setMessages((prev) => [...prev, res.data]);
      setDraft("");
      setSpoiler(false);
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

  function conversationLabel(conv: ConversationSummaryPublic): string {
    if (conv.title) return conv.title;
    const others = conv.participants.filter((p) => p.userId !== user?.id);
    if (others.length === 0) return "Conversation";
    return others.map((o) => o.displayName).join(", ");
  }

  return (
    <div className={styles.page}>
      <header className={styles.pageHeader}>
        <h1>{t("messages", { defaultValue: "Messages" })}</h1>
      </header>

      <SplitView
        primary={
          <div style={{ display: "grid", gap: "var(--space-3)" }}>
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
              <ul className={styles.list}>
                {conversations.map((conv) => (
                  <li key={conv.id} className={styles.listItem}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "var(--space-2)",
                      }}
                    >
                      <Link to={`/social/messages/${conv.id}`}>
                        <strong>{conversationLabel(conv)}</strong>
                      </Link>
                      {conv.unreadCount > 0 && (
                        <Badge>{conv.unreadCount}</Badge>
                      )}
                    </div>
                    {conv.lastMessagePreview && (
                      <p className={styles.lead} style={{ margin: 0 }}>
                        {conv.lastMessagePreview}
                      </p>
                    )}
                    {tab === "requests" && (
                      <div
                        style={{
                          display: "flex",
                          gap: "var(--space-2)",
                          marginTop: "var(--space-2)",
                        }}
                      >
                        <Button
                          variant="primary"
                          onClick={() =>
                            void handleRequestResponse(conv.id, true)
                          }
                        >
                          {t("accept", { defaultValue: "Accept" })}
                        </Button>
                        <Button
                          onClick={() =>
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
          </div>
        }
        secondary={
          !conversationId || !activeConv ? (
            <EmptyState
              title={t("selectConversation", {
                defaultValue: "Select a conversation",
              })}
            />
          ) : (
            <div style={{ display: "grid", gap: "var(--space-3)" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "var(--space-2)",
                  flexWrap: "wrap",
                }}
              >
                <h2 style={{ margin: 0 }}>{conversationLabel(activeConv)}</h2>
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

              <ul className={styles.list}>
                {messages.map((m) => (
                  <li key={m.id} className={styles.listItem}>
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
                      <span className={styles.lead}>
                        {new Date(m.createdAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <div style={{ marginBlock: "var(--space-1)" }}>
                      {m.deletedAt ? (
                        <em className={styles.lead}>Message deleted</em>
                      ) : m.blockedByViewer ? (
                        <em className={styles.lead}>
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
                            onClick={() => void handleReact(m.id, rx.emoji)}
                          >
                            {rx.emoji} {rx.count}
                          </Button>
                        ))}
                        <EmojiPickerPopover
                          label="+"
                          ariaLabel="Add reaction"
                          onSelect={(emoji) => void handleReact(m.id, emoji)}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>

              <form
                onSubmit={(e) => void handleSend(e)}
                className={styles.form}
              >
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
                  <label
                    style={{ display: "inline-flex", gap: "var(--space-1)" }}
                  >
                    <input
                      type="checkbox"
                      checked={spoiler}
                      onChange={(e) => setSpoiler(e.target.checked)}
                    />
                    <span>{t("markSpoiler", { defaultValue: "Spoiler" })}</span>
                  </label>
                  <Button type="submit" variant="primary" disabled={sending}>
                    {t("send", { defaultValue: "Send" })}
                  </Button>
                </div>
              </form>
            </div>
          )
        }
      />
    </div>
  );
}
