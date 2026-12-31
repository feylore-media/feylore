import { ItemTags } from "../ItemTags";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { NavBackLink } from "../../../components/icons/NavLinks";
import { useTranslation } from "react-i18next";
import type { PlaybackManifest } from "@shared/playback";
import { useAccountApi } from "../../useAccountApi";
import { useAudiobookDetail } from "../../../hooks/audiobooks/useAudiobookDetail";
import { AudiobookDetailHero } from "../../../components/audiobooks/AudiobookDetailHero";
import { AudiobookDetailSections } from "../../../components/audiobooks/AudiobookDetailSections";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { WorkShelfDiscovery } from "../../../components/work-detail/WorkShelfDiscovery";
import { RelatedMediaSection } from "../../../components/work-detail/RelatedMediaSection";
import { PhysicalCopiesSection } from "../../../components/books/detail/PhysicalCopiesSection";
import { ManualProgressControl } from "../../../components/journal/ManualProgressControl";
import { WorkJournalSection } from "../../../components/journal/WorkJournalSection";
import { WorkSocialContextSection } from "../../../components/social/WorkSocialContextSection";
import { AudiobookM4bPanel } from "../../../components/audiobooks/AudiobookM4bPanel";
import { EmptyState, LoadingState } from "../../../components/states";
import { Button, ButtonLink } from "../../../components/primitives";
import {
  isActivePlaybackSubject,
  isPlayerVisible,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { useDownloads } from "../../../downloads/useDownloads";
import styles from "../../../components/audiobooks/audiobooks.module.css";

function selectPrimaryRepresentationId(
  audiobook: NonNullable<ReturnType<typeof useAudiobookDetail>["audiobook"]>,
): string | null {
  const progressRepId = audiobook.userState.progressRepresentationId;
  if (
    progressRepId &&
    audiobook.representations.some((r) => r.id === progressRepId)
  ) {
    return progressRepId;
  }
  const available = audiobook.representations.find((r) => !r.unavailableAt);
  return available?.id ?? audiobook.representations[0]?.id ?? null;
}

export function AudiobookDetailPage() {
  const api = useAccountApi();
  const { t } = useTranslation("audiobooks");
  const { t: td } = useTranslation("downloads");
  const { slug } = useParams<{ slug: string }>();
  const canManage = usePermission(PERMISSIONS.AUDIOBOOKS_WRITE);
  const { audiobook, loading, error, refreshError, reload, updateUserState } =
    useAudiobookDetail(slug);
  const {
    playManifest,
    playDownload,
    state: playbackState,
    pause,
    resume,
  } = usePlayback();
  const { getDownloadForFile, startDownload, activeProgress } = useDownloads();
  const [rating, setRating] = useState<number | null>(null);
  const [startingPlayback, setStartingPlayback] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);

  useEffect(() => {
    if (audiobook) setRating(audiobook.userState.rating);
  }, [audiobook]);

  const primaryRepresentationId = useMemo(
    () => (audiobook ? selectPrimaryRepresentationId(audiobook) : null),
    [audiobook],
  );

  const primaryRep = audiobook?.representations.find(
    (r) => r.id === primaryRepresentationId,
  );
  const primaryFileId =
    primaryRep?.files.find((f) => f.role === "content")?.id ??
    primaryRep?.files[0]?.id;
  const audioDownload = primaryFileId
    ? getDownloadForFile(primaryFileId)
    : undefined;

  const isThisAudiobookActive = useMemo(
    () =>
      audiobook
        ? isActivePlaybackSubject(playbackState, "audiobook", audiobook.id)
        : false,
    [audiobook, playbackState],
  );

  const isThisAudiobookPlaying = useMemo(
    () =>
      isThisAudiobookActive &&
      (playbackState.status === "playing" ||
        playbackState.status === "loading"),
    [isThisAudiobookActive, playbackState.status],
  );

  const handlePlay = useCallback(
    async (representationId: string) => {
      if (
        isThisAudiobookActive &&
        playbackState.status === "paused" &&
        playbackState.currentItem?.representationId === representationId
      ) {
        resume();
        return;
      }

      if (
        isThisAudiobookActive &&
        (playbackState.status === "playing" ||
          playbackState.status === "loading")
      ) {
        pause();
        return;
      }

      setPlayError(null);
      setStartingPlayback(true);
      try {
        if (
          !navigator.onLine &&
          audioDownload?.preparePayload?.representationId === representationId
        ) {
          try {
            await playDownload(audioDownload);
          } catch {
            setPlayError(td("missingMedia"));
          }
          return;
        }
        const manifestRes = await api<{ data: PlaybackManifest }>(
          `/representations/${representationId}/playback`,
        );
        await playManifest(manifestRes.data);
      } catch (err) {
        setPlayError(err instanceof Error ? err.message : t("playError"));
      } finally {
        setStartingPlayback(false);
      }
    },
    [
      api,
      isThisAudiobookActive,
      audioDownload,
      td,
      pause,
      playManifest,
      playDownload,
      playbackState.currentItem?.representationId,
      playbackState.status,
      resume,
      t,
    ],
  );

  if (loading) return <LoadingState />;
  if (error || !audiobook || !slug) {
    return (
      <div className={styles.detailPage}>
        <EmptyState ns="audiobooks" titleKey="audiobookNotFound" />
        <ButtonLink to="/audiobooks/library">{t("backToLibrary")}</ButtonLink>
      </div>
    );
  }

  async function toggleFavorite() {
    if (!audiobook) return;
    const next = !audiobook.userState.favorite;
    await api(`/audiobooks/${audiobook.slug}/favorite`, {
      method: "PUT",
      body: JSON.stringify({ favorite: next }),
    });
    updateUserState({ favorite: next });
  }

  async function handleDownload() {
    if (!primaryRep || !primaryFileId) return;
    await startDownload(primaryFileId, primaryRep.id);
  }

  function renderDownloadLabel() {
    if (!primaryRep || !primaryFileId) return td("download");

    if (audioDownload?.status === "available") return td("downloaded");
    if (
      audioDownload?.status === "queued" ||
      audioDownload?.status === "in_progress"
    ) {
      const progress = audioDownload.id
        ? activeProgress[audioDownload.id]
        : undefined;
      if (progress != null && audioDownload.bytesTotal) {
        return td("progress", {
          percent: Math.min(
            100,
            Math.round((progress / audioDownload.bytesTotal) * 100),
          ),
        });
      }
      return td("downloading");
    }
    if (audioDownload?.status === "failed") return td("retry");
    return td("download");
  }

  const downloadDisabled =
    audioDownload?.status === "queued" ||
    audioDownload?.status === "in_progress" ||
    audioDownload?.status === "available";

  return (
    <div className={styles.detailPage}>
      <NavBackLink to="/audiobooks/library">{t("backToLibrary")}</NavBackLink>

      {refreshError && (
        <div className={styles.errorBanner} role="alert">
          <span>{refreshError}</span>
          <Button type="button" onClick={reload}>
            {t("retry")}
          </Button>
        </div>
      )}

      {playError && (
        <div className={styles.errorBanner} role="alert">
          {playError}
        </div>
      )}

      <AudiobookDetailHero
        audiobook={audiobook}
        primaryRepresentationId={primaryRepresentationId}
        sessionActive={isThisAudiobookActive && isPlayerVisible(playbackState)}
        isPlaying={isThisAudiobookPlaying}
        isPaused={isThisAudiobookActive && playbackState.status === "paused"}
        startingPlayback={startingPlayback}
        onPlay={handlePlay}
        onFavoriteToggle={toggleFavorite}
        onDownload={primaryFileId ? handleDownload : undefined}
        downloadLabel={renderDownloadLabel()}
        downloadDisabled={downloadDisabled}
      />

      <ItemTags type="audiobook" id={audiobook.id} title={audiobook.title} />
      <WorkShelfDiscovery subjectType="audiobook" subjectId={audiobook.id} />
      <RelatedMediaSection
        entityType="audiobook"
        entityId={audiobook.id}
        entitySlug={audiobook.slug}
        canManage={canManage}
        onChanged={reload}
      />
      <AudiobookDetailSections
        audiobook={audiobook}
        rating={rating}
        onRatingChange={(next) => {
          setRating(next);
          updateUserState({ rating: next });
        }}
      />
      <AudiobookM4bPanel
        audiobook={audiobook}
        representationId={primaryRepresentationId}
        onReload={reload}
      />
      <PhysicalCopiesSection
        slug={audiobook.slug}
        manifestations={audiobook.manifestations}
        refreshVersion={0}
        resourceBase="audiobooks"
      />
      <ManualProgressControl
        workType="audiobook"
        workId={audiobook.id}
        mediaType="audiobooks"
        representationId={primaryRepresentationId}
        onUpdated={reload}
      />
      <WorkJournalSection
        workType="audiobook"
        workId={audiobook.id}
        workTitle={audiobook.title}
      />
      <WorkSocialContextSection workType="audiobook" workId={audiobook.id} />
      <WorkSocialContextSection
        workType="audiobook"
        workId={audiobook.id}
      />
    </div>
  );
}
