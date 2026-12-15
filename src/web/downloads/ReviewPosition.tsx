import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import type { DownloadPublic } from "@shared/downloads";
import type { PlaybackLocator, PlaybackManifest } from "@shared/playback";
import { useAccountApi } from "../app/useAccountApi";
import { Button } from "../components/primitives";
import { formatPlaybackTime } from "../playback/components/playbackUtils";
import { usePlayback } from "../playback/context/PlaybackContext";
import {
  downloadCheckpoint,
  pendingPosition,
  saveDownloadPosition,
  watchDownloadPositions,
} from "./position";
import { downloadedManifest } from "./playback";

interface Review {
  snapshot: string;
  manifest: PlaybackManifest;
  server: {
    locator: PlaybackLocator;
    representationId: string | null;
    revision: string;
  } | null;
}

export function ReviewPosition({ download }: { download: DownloadPublic }) {
  const { t } = useTranslation("downloads");
  const api = useAccountApi();
  const { state } = usePlayback();
  const id = download.id;
  const snapshot = useSyncExternalStore(watchDownloadPositions, () =>
    downloadCheckpoint(id),
  );
  const local = pendingPosition(snapshot);
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (!local || !snapshot) return null;
  if (state.currentItem?.downloadId === id) return <p>{t("stopToSync")}</p>;
  const current = review?.snapshot === snapshot ? review : undefined;
  async function compare() {
    if (!snapshot) return;
    setBusy(true);
    setMessage("");
    try {
      const settings = await api<{ data: { progressSyncEnabled: boolean } }>(
        "/settings/playback",
      );
      if (!settings.data.progressSyncEnabled) {
        setMessage(t("disabledSync"));
        return;
      }
      const manifest = await downloadedManifest(download);
      const query = new URLSearchParams({
        subjectType: manifest.subject.type,
        subjectId: manifest.subject.id,
      });
      const { data: server, supportsReconciliation } = await api<{
        data: Review["server"];
        supportsReconciliation?: boolean;
      }>("/playback/progress?" + query);
      if (supportsReconciliation !== true || (server && !server.revision))
        throw new Error();
      setReview({ snapshot, manifest, server });
    } catch {
      setMessage(t("syncFailed"));
    } finally {
      setBusy(false);
    }
  }
  async function resolve(choice: "device" | "server") {
    if (!current || !local || downloadCheckpoint(id) !== snapshot) return;
    setBusy(true);
    setMessage("");
    const { server, manifest } = current;
    try {
      if (choice === "device") {
        const result = await api<{ reconciled?: boolean }>(
          "/playback/progress/reconcile",
          {
            method: "PUT",
            body: JSON.stringify({
              subjectType: manifest.subject.type,
              subjectId: manifest.subject.id,
              representationId: manifest.representationId,
              locator: local,
              reconcile: {
                downloadId: id,
                expectedRevision: server?.revision ?? null,
              },
            }),
          },
        );
        if (result.reconciled !== true) throw new Error();
      }
      if (downloadCheckpoint(id) === snapshot) {
        const compatible =
          !server?.representationId ||
          server.representationId === manifest.representationId;
        saveDownloadPosition(
          id,
          choice === "device"
            ? local
            : compatible
              ? server?.locator
              : undefined,
        );
      }
    } catch {
      setMessage(t("syncFailed"));
    } finally {
      setReview(undefined);
      setBusy(false);
    }
  }
  function describe(value: PlaybackLocator) {
    if (value.completed) return t("finishedPosition");
    const time = formatPlaybackTime(value.positionSeconds);
    return value.trackIndex == null
      ? time
      : t("partPosition", { part: value.trackIndex + 1, time });
  }
  return (
    <div>
      <p>{t("devicePosition", { position: describe(local) })}</p>
      {!current ? (
        <Button disabled={busy} onClick={() => void compare()}>
          {t("review")}
        </Button>
      ) : (
        <>
          <p>
            {t("serverPosition", {
              position: current.server
                ? describe(current.server.locator)
                : t("noPosition"),
            })}
          </p>
          {current.server?.representationId &&
            current.server.representationId !==
              current.manifest.representationId && <p>{t("otherEdition")}</p>}
          <Button disabled={busy} onClick={() => void resolve("device")}>
            {t("useDevice")}
          </Button>
          <Button disabled={busy} onClick={() => void resolve("server")}>
            {t("useServer")}
          </Button>
          <Button disabled={busy} onClick={() => setReview(undefined)}>
            {t("later")}
          </Button>
        </>
      )}
      {message && <p role="alert">{message}</p>}
    </div>
  );
}
