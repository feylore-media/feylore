import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ConversationMessagePublic } from "@shared/messaging";
import { api } from "../../app/api";
import { useAuth } from "../../app/auth-context";
import { useRealtimeOptional } from "../../realtime/RealtimeProvider";
import { Button, Input } from "../primitives";
import { MentionText } from "../mentions";
import { UserIdentity } from "../users";

export interface QuickReplyTarget {
  userId: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
}

export function QuickReplyPopover({
  target,
  onClose,
}: {
  target: QuickReplyTarget;
  onClose: () => void;
}) {
  const { t } = useTranslation("common");
  const { user } = useAuth();
  const realtime = useRealtimeOptional();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConversationMessagePublic[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMessages = useCallback(async (cid: string) => {
    const res = await api<{ data: ConversationMessagePublic[] }>(
      `/conversations/${encodeURIComponent(cid)}/messages?limit=25`,
    );
    setMessages(res.data);
  }, []);

  useEffect(() => {
    let live = true;
    setError(null);
    void api<{ data: { id: string } }>("/conversations/direct", {
      method: "POST",
      body: JSON.stringify({ targetUserId: target.userId }),
    })
      .then(async (res) => {
        if (!live) return;
        setConversationId(res.data.id);
        await loadMessages(res.data.id);
      })
      .catch((err) => {
        if (live) {
          setError(
            err instanceof Error ? err.message : "Could not open conversation.",
          );
        }
      });
    return () => {
      live = false;
    };
  }, [target.userId, loadMessages]);

  useEffect(() => {
    if (!realtime || !conversationId) return;
    return realtime.subscribe("messaging", (ev) => {
      if (ev.entityId === conversationId) {
        void loadMessages(conversationId);
      }
    });
  }, [realtime, conversationId, loadMessages]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !conversationId || sending) return;
    setSending(true);
    try {
      const res = await api<{ data: ConversationMessagePublic }>(
        `/conversations/${encodeURIComponent(conversationId)}/messages`,
        {
          method: "POST",
          body: JSON.stringify({ body: trimmed }),
        },
      );
      setMessages((prev) => [...prev, res.data]);
      setDraft("");
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      aria-label={`Quick chat with ${target.displayName}`}
      style={{
        position: "fixed",
        insetBlockEnd: "var(--space-3)",
        insetInlineEnd: "calc(18rem + var(--space-4))",
        width: "21rem",
        maxWidth: "calc(100vw - 2rem)",
        maxHeight: "26rem",
        display: "flex",
        flexDirection: "column",
        background: "var(--color-surface-raised)",
        border: "1px solid var(--color-border)",
        borderRadius: "var(--radius-md)",
        boxShadow: "var(--shadow-lg)",
        zIndex: 55,
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "var(--space-2)",
          padding: "var(--space-2) var(--space-3)",
          borderBottom: "1px solid var(--color-divider)",
        }}
      >
        <UserIdentity
          user={{
            id: target.userId,
            displayName: target.displayName,
            discriminator: target.discriminator ?? null,
            profileHandle: target.profileHandle ?? null,
          }}
          variant="compact"
        />
        <div
          style={{
            display: "flex",
            gap: "var(--space-2)",
            alignItems: "center",
          }}
        >
          {conversationId && (
            <Link
              to={`/social/messages/${conversationId}`}
              style={{ fontSize: "var(--text-xs)" }}
              onClick={onClose}
            >
              {t("openFullChat", { defaultValue: "Expand" })}
            </Link>
          )}
          <button
            type="button"
            aria-label={t("close", { defaultValue: "Close" })}
            onClick={onClose}
            style={{
              border: 0,
              background: "transparent",
              color: "var(--color-text-muted)",
              cursor: "pointer",
            }}
          >
            ×
          </button>
        </div>
      </header>

      <div
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "var(--space-2) var(--space-3)",
          display: "grid",
          gap: "var(--space-2)",
          alignContent: "start",
        }}
      >
        {error ? (
          <p role="alert" style={{ color: "var(--color-danger)", margin: 0 }}>
            {error}
          </p>
        ) : messages.length === 0 ? (
          <p
            style={{
              color: "var(--color-text-muted)",
              fontSize: "var(--text-sm)",
              margin: 0,
            }}
          >
            {t("noMessagesYet", { defaultValue: "Say hello!" })}
          </p>
        ) : (
          messages.map((m) => {
            const own = m.senderUserId === user?.id;
            return (
              <div
                key={m.id}
                style={{
                  justifySelf: own ? "end" : "start",
                  maxWidth: "85%",
                  padding: "var(--space-1) var(--space-2)",
                  borderRadius: "var(--radius-sm)",
                  background: own
                    ? "var(--color-accent-subtle)"
                    : "var(--color-surface)",
                  fontSize: "var(--text-sm)",
                }}
              >
                {m.deletedAt ? (
                  <em style={{ color: "var(--color-text-muted)" }}>
                    Message deleted
                  </em>
                ) : m.blockedByViewer ? (
                  <em style={{ color: "var(--color-text-muted)" }}>
                    Blocked message hidden
                  </em>
                ) : (
                  <MentionText text={m.body} mentions={m.mentions} />
                )}
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={(e) => void handleSend(e)}
        style={{
          display: "flex",
          gap: "var(--space-2)",
          padding: "var(--space-2)",
          borderTop: "1px solid var(--color-divider)",
        }}
      >
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t("writeMessage", { defaultValue: "Write a message…" })}
          aria-label={t("writeMessage", { defaultValue: "Write a message" })}
          disabled={!conversationId || sending}
        />
        <Button
          type="submit"
          variant="primary"
          disabled={!conversationId || sending}
        >
          {t("send", { defaultValue: "Send" })}
        </Button>
      </form>
    </section>
  );
}
