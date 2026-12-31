import type {
  SocialReactionSummary,
  SocialReactionTargetType,
} from "@shared/social";
import { api } from "../../app/api";
import { Button } from "../primitives";
import { EmojiPickerPopover } from "../ui";

export function ReactionBar({
  targetType,
  targetId,
  reactions,
  onUpdated,
}: {
  targetType: SocialReactionTargetType;
  targetId: string;
  reactions: SocialReactionSummary[];
  onUpdated: (next: SocialReactionSummary[]) => void;
}) {
  async function toggle(emoji: string) {
    const res = await api<{
      data: { reacted: boolean; reactions: SocialReactionSummary[] };
    }>("/social/reactions", {
      method: "POST",
      body: JSON.stringify({ targetType, targetId, emoji }),
    });
    onUpdated(res.data.reactions);
  }

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "var(--space-1)",
        flexWrap: "wrap",
      }}
    >
      {reactions.map((rx) => (
        <Button
          key={rx.emoji}
          variant={rx.viewerReacted ? "primary" : "default"}
          onClick={() => void toggle(rx.emoji)}
        >
          {rx.emoji} {rx.count}
        </Button>
      ))}
      <EmojiPickerPopover
        label="+"
        ariaLabel="Add reaction"
        onSelect={(emoji) => void toggle(emoji)}
      />
    </div>
  );
}
