import { useState } from "react";

/** A replacement artwork file gets a fresh attempt after an earlier failure. */
export function useArtworkFailure(fileId: string | null) {
  const [failedId, setFailedId] = useState<string | null>(null);
  return {
    failed: fileId !== null && fileId === failedId,
    onError: () => setFailedId(fileId),
  };
}
