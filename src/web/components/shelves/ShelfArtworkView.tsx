import { useEffect, useState } from "react";
import type { ShelfPublic } from "@shared/shelves";
import { ShelfIcon } from "../icons/ShelfIcon";

export function ShelfArtworkView({
  shelf,
  className,
  size = "md",
}: {
  shelf: Pick<ShelfPublic, "id" | "icon" | "artworkFileId">;
  className?: string;
  size?: "sm" | "md" | "lg";
}) {
  const [unavailableFileId, setUnavailableFileId] = useState<string | null>(
    null,
  );
  useEffect(() => setUnavailableFileId(null), [shelf.artworkFileId]);
  if (shelf.artworkFileId && unavailableFileId !== shelf.artworkFileId) {
    return (
      <img
        src={`/api/v1/files/${shelf.artworkFileId}/content`}
        alt=""
        aria-hidden="true"
        className={className}
        loading="lazy"
        onError={() => setUnavailableFileId(shelf.artworkFileId)}
      />
    );
  }
  return (
    <ShelfIcon iconId={shelf.icon} identity size={size} className={className} />
  );
}
