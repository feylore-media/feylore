import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { WorkSocialContextPublic } from "@shared/social";
import { api } from "../../app/api";
import { UserIdentity } from "../users";

export function WorkSocialContextSection({
  workType,
  workId,
}: {
  workType: string;
  workId: string;
}) {
  const { t } = useTranslation("common");
  const [context, setContext] = useState<WorkSocialContextPublic | null>(null);

  useEffect(() => {
    let live = true;
    void api<{ data: WorkSocialContextPublic }>(
      `/social/works/${encodeURIComponent(workType)}/${encodeURIComponent(workId)}/context`,
    )
      .then((res) => {
        if (live) setContext(res.data);
      })
      .catch(() => {
        if (live) setContext(null);
      });
    return () => {
      live = false;
    };
  }, [workType, workId]);

  if (!context) return null;

  const hasAny =
    context.friendsCurrentlyConsuming.length > 0 ||
    context.friendsConsumed.length > 0 ||
    context.friendsWishlisted.length > 0 ||
    context.eligibleReviews.length > 0 ||
    context.eligibleQuotes.length > 0 ||
    context.relevantClubs.length > 0;

  if (!hasAny) return null;

  return (
    <section
      aria-label={t("social.workContextTitle", {
        defaultValue: "Friends & Community",
      })}
      style={{
        display: "grid",
        gap: "var(--space-3)",
        padding: "var(--space-4)",
        borderRadius: "var(--radius-md)",
        background: "var(--color-surface-elevated)",
        border: "1px solid var(--color-border-subtle)",
      }}
    >
      <h2 style={{ margin: 0, fontSize: "var(--font-size-lg)" }}>
        {t("social.workContextTitle", {
          defaultValue: "Friends & Community",
        })}
      </h2>

      {context.friendsCurrentlyConsuming.length > 0 && (
        <div>
          <strong style={{ fontSize: "var(--font-size-sm)" }}>
            {t("social.currentlyConsuming", {
              defaultValue: "Friends currently enjoying",
            })}
          </strong>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-2)",
              marginTop: "var(--space-1)",
            }}
          >
            {context.friendsCurrentlyConsuming.map((u) => (
              <UserIdentity key={u.id} user={u} variant="compact" />
            ))}
          </div>
        </div>
      )}

      {context.friendsConsumed.length > 0 && (
        <div>
          <strong style={{ fontSize: "var(--font-size-sm)" }}>
            {t("social.friendsConsumed", {
              defaultValue: "Friends who rated or reviewed",
            })}
          </strong>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-2)",
              marginTop: "var(--space-1)",
            }}
          >
            {context.friendsConsumed.map((u) => (
              <UserIdentity key={u.id} user={u} variant="compact" />
            ))}
          </div>
        </div>
      )}

      {context.friendsWishlisted.length > 0 && (
        <div>
          <strong style={{ fontSize: "var(--font-size-sm)" }}>
            {t("social.friendsWishlisted", {
              defaultValue: "Friends with this planned",
            })}
          </strong>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-2)",
              marginTop: "var(--space-1)",
            }}
          >
            {context.friendsWishlisted.map((u) => (
              <UserIdentity key={u.id} user={u} variant="compact" />
            ))}
          </div>
        </div>
      )}

      {context.eligibleReviews.length > 0 && (
        <div style={{ display: "grid", gap: "var(--space-2)" }}>
          <strong style={{ fontSize: "var(--font-size-sm)" }}>
            {t("social.communityReviews", { defaultValue: "Reviews" })}
          </strong>
          {context.eligibleReviews.map((r) => (
            <article
              key={r.id}
              style={{
                padding: "var(--space-2)",
                borderRadius: "var(--radius-sm)",
                background: "var(--color-surface)",
              }}
            >
              <UserIdentity user={r.author} variant="compact" />
              <p style={{ margin: "var(--space-1) 0 0" }}>{r.excerpt}</p>
            </article>
          ))}
        </div>
      )}

      {context.eligibleQuotes.length > 0 && (
        <div style={{ display: "grid", gap: "var(--space-2)" }}>
          <strong style={{ fontSize: "var(--font-size-sm)" }}>
            {t("social.communityQuotes", { defaultValue: "Shared Quotes" })}
          </strong>
          {context.eligibleQuotes.map((q) => (
            <blockquote
              key={q.id}
              style={{
                margin: 0,
                padding: "var(--space-2)",
                borderLeft: "2px solid var(--color-accent)",
              }}
            >
              <p style={{ margin: "0 0 var(--space-1)" }}>“{q.quote}”</p>
              <UserIdentity user={q.author} variant="compact" />
            </blockquote>
          ))}
        </div>
      )}

      {context.relevantClubs.length > 0 && (
        <div>
          <strong style={{ fontSize: "var(--font-size-sm)" }}>
            {t("social.relevantClubs", { defaultValue: "Clubs" })}
          </strong>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-2)",
              marginTop: "var(--space-1)",
            }}
          >
            {context.relevantClubs.map((c) => (
              <Link key={c.id} to={`/clubs/${c.id}`}>
                {c.name}
              </Link>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
