import { useEffect, useId, useRef, useState } from "react";
import {
  formatMentionToken,
  type MentionCandidate,
  type MentionContextType,
} from "@shared/mentions";
import { api } from "../../app/api";
import { TextArea } from "../primitives";
import { UserAvatar } from "../users";
import styles from "./mentions.module.css";

export interface MentionTextAreaProps extends Omit<
  React.TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "onChange"
> {
  value: string;
  onChange: (nextValue: string) => void;
  contextType: MentionContextType;
  contextId: string;
}

interface ActiveTrigger {
  start: number;
  end: number;
  query: string;
}

function detectTrigger(text: string, caret: number): ActiveTrigger | null {
  const before = text.slice(0, caret);
  const match = before.match(/(?:^|[\s([{"'])@([^\s@{}]{0,48})$/i);
  if (!match) return null;
  const query = match[1] ?? "";
  const atIndex = before.lastIndexOf("@");
  if (atIndex < 0) return null;
  return { start: atIndex, end: caret, query };
}

export function MentionTextArea({
  value,
  onChange,
  contextType,
  contextId,
  onKeyDown,
  ...rest
}: MentionTextAreaProps) {
  const listboxId = useId();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [trigger, setTrigger] = useState<ActiveTrigger | null>(null);
  const [candidates, setCandidates] = useState<MentionCandidate[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!trigger) {
      setCandidates([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({
        contextType,
        contextId,
        q: trigger.query,
        limit: "8",
      });
      void api<{ data: MentionCandidate[] }>(`/mentions/candidates?${params}`)
        .then((res) => {
          if (!cancelled) {
            setCandidates(res.data);
            setActiveIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) setCandidates([]);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trigger, contextType, contextId]);

  function applyCandidate(candidate: MentionCandidate) {
    if (!trigger) return;
    const insertion = `${formatMentionToken(candidate.userId)} `;
    const nextValue =
      value.slice(0, trigger.start) + insertion + value.slice(trigger.end);
    onChange(nextValue);
    setTrigger(null);
    setCandidates([]);
    const nextCaret = trigger.start + insertion.length;
    requestAnimationFrame(() => {
      const el = wrapperRef.current?.querySelector("textarea");
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  }

  function handleTextChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const next = e.target.value;
    onChange(next);
    const caret = e.target.selectionStart ?? next.length;
    setTrigger(detectTrigger(next, caret));
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (trigger && candidates.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % candidates.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + candidates.length) % candidates.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const chosen = candidates[activeIndex];
        if (chosen) applyCandidate(chosen);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setTrigger(null);
        setCandidates([]);
        return;
      }
    }
    onKeyDown?.(e);
  }

  return (
    <div ref={wrapperRef} className={styles.composerWrapper}>
      <TextArea
        value={value}
        onChange={handleTextChange}
        onKeyDown={handleKeyDown}
        aria-autocomplete="list"
        aria-controls={candidates.length > 0 ? listboxId : undefined}
        aria-expanded={candidates.length > 0}
        {...rest}
      />
      {trigger && candidates.length > 0 && (
        <div id={listboxId} role="listbox" className={styles.candidateList}>
          {candidates.map((candidate, index) => (
            <button
              key={candidate.userId}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              className={
                index === activeIndex
                  ? `${styles.candidateItem} ${styles.candidateItemActive}`
                  : styles.candidateItem
              }
              onMouseDown={(e) => {
                e.preventDefault();
                applyCandidate(candidate);
              }}
            >
              <UserAvatar
                displayName={candidate.displayName}
                avatarUrl={candidate.avatarUrl}
              />
              <span className={styles.candidateMeta}>
                <span className={styles.candidateDisplay}>
                  {candidate.displayName}
                </span>
                <span className={styles.candidateHandle}>
                  #{candidate.discriminator}
                  {candidate.pronouns ? ` · ${candidate.pronouns}` : ""}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
