import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  SocialCommentPublic,
  SocialCommentTargetType,
} from "@shared/social";
import { api } from "../../app/api";
import { useAuth } from "../../app/auth-context";
import { Button, TextArea } from "../primitives";
import { UserIdentity } from "../users";
import { ReactionBar } from "./ReactionBar";

export function CommentThread({
  targetType,
  targetId,
  title,
  ownerUserId,
}: {
  targetType: SocialCommentTargetType;
  targetId: string;
  title?: string;
  ownerUserId?: string;
}) {
  const { t } = useTranslation("common");
  const { user } = useAuth();
  const [comments, setComments] = useState<SocialCommentPublic[]>([]);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await api<{ data: SocialCommentPublic[] }>(
      `/social/comments?targetType=${encodeURIComponent(targetType)}&targetId=${encodeURIComponent(targetId)}&limit=50`,
    );
    setComments(res.data);
  }, [targetType, targetId]);

  useEffect(() => {
    void load().catch(() => setComments([]));
  }, [load]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const res = await api<{ data: SocialCommentPublic }>("/social/comments", {
        method: "POST",
        body: JSON.stringify({ targetType, targetId, body: trimmed }),
      });
      setComments((prev) =>
        prev.some((c) => c.id === res.data.id) ? prev : [...prev, res.data],
      );
      setBody("");
    } finally {
      setBusy(false);
    }
  }

  async function remove(commentId: string) {
    await api(`/social/comments/${encodeURIComponent(commentId)}`, {
      method: "DELETE",
    });
    await load();
  }

  return (
    <section style={{ display: "grid", gap: "var(--space-3)" }}>
      {title && <h2 style={{ margin: 0, fontSize: "1.125rem" }}>{title}</h2>}
      <form
        onSubmit={(e) => void submit(e)}
        style={{ display: "grid", gap: "var(--space-2)" }}
      >
        <TextArea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={t("writeComment", { defaultValue: "Write a comment…" })}
          rows={2}
          maxLength={2000}
        />
        <div>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !body.trim()}
          >
            {t("postComment", { defaultValue: "Post" })}
          </Button>
        </div>
      </form>

      {comments.length === 0 ? (
        <p style={{ color: "var(--color-text-muted)", margin: 0 }}>
          {t("noCommentsYet", { defaultValue: "No comments yet." })}
        </p>
      ) : (
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            display: "grid",
            gap: "var(--space-2)",
          }}
        >
          {comments.map((c) => {
            const canDelete =
              !c.deletedAt &&
              (c.authorUserId === user?.id || ownerUserId === user?.id);
            return (
              <li
                key={c.id}
                style={{
                  padding: "var(--space-2) var(--space-3)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--color-surface)",
                  display: "grid",
                  gap: "var(--space-1)",
                }}
              >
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
                      id: c.authorUserId,
                      displayName: c.authorDisplayName,
                      discriminator: c.authorDiscriminator,
                      profileHandle: c.authorProfileHandle,
                      avatarUrl: c.authorAvatarUrl,
                      cosmetics: c.authorCosmetics,
                    }}
                    variant="compact"
                  />
                  <span
                    style={{
                      fontSize: "var(--text-xs)",
                      color: "var(--color-text-muted)",
                    }}
                  >
                    {new Date(c.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <p style={{ margin: 0 }}>
                  {c.deletedAt ? (
                    <em style={{ color: "var(--color-text-muted)" }}>
                      Comment deleted
                    </em>
                  ) : c.blockedByViewer ? (
                    <em style={{ color: "var(--color-text-muted)" }}>
                      Blocked comment hidden
                    </em>
                  ) : (
                    c.body
                  )}
                </p>
                {!c.deletedAt && !c.blockedByViewer && (
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "var(--space-2)",
                    }}
                  >
                    <ReactionBar
                      targetType="comment"
                      targetId={c.id}
                      reactions={c.reactions}
                      onUpdated={(next) =>
                        setComments((prev) =>
                          prev.map((row) =>
                            row.id === c.id ? { ...row, reactions: next } : row,
                          ),
                        )
                      }
                    />
                    {canDelete && (
                      <Button type="button" onClick={() => void remove(c.id)}>
                        {t("delete", { defaultValue: "Delete" })}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
