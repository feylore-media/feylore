import type { AudiobookDetail } from "@shared/audiobooks";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { AudiobookCover } from "./AudiobookCover";
import { AudiobookActions } from "./AudiobookActions";
import { audiobookEditPath } from "../../routes/paths";
import { WorkIdentity } from "../work-detail/WorkIdentity";
import { ButtonLink } from "../primitives";
import { MediaProgress } from "../ui/MediaProgress";
import { StatusIndicator } from "../ui";
import styles from "./audiobooks.module.css";

interface AudiobookDetailHeroProps {
  audiobook: AudiobookDetail;
  primaryRepresentationId: string | null;
  sessionActive: boolean;
  isPlaying: boolean;
  isPaused: boolean;
  startingPlayback: boolean;
  onPlay: (representationId: string) => void;
  onFavoriteToggle: () => void;
  onDownload?: () => void;
  downloadLabel?: React.ReactNode;
  downloadDisabled?: boolean;
}

export function AudiobookDetailHero({
  audiobook,
  primaryRepresentationId,
  sessionActive,
  isPlaying,
  isPaused,
  startingPlayback,
  onPlay,
  onFavoriteToggle,
  onDownload,
  downloadLabel,
  downloadDisabled,
}: AudiobookDetailHeroProps) {
  const { t } = useTranslation("audiobooks");
  const progress = audiobook.userState.progress;
  const progressPct = progress?.completed
    ? 100
    : progress?.durationSeconds && progress.positionSeconds > 0
      ? Math.round((progress.positionSeconds / progress.durationSeconds) * 100)
      : null;
  const hasProgress = progressPct != null && progressPct > 0;
  const runtime = audiobook.representations.find(
    (rep) => rep.id === primaryRepresentationId,
  )?.runtimeSeconds;

  return (
    <WorkIdentity
      className={styles.detailHero}
      artworkClassName={styles.detailHeroCover}
      bodyClassName={styles.detailHeroBody}
      artwork={
        <AudiobookCover
          coverFileId={audiobook.coverFileId}
          title={audiobook.title}
        />
      }
    >
      <h1 className={styles.detailTitle}>{audiobook.title}</h1>
      {audiobook.subtitle && (
        <p className={styles.detailSubtitle}>{audiobook.subtitle}</p>
      )}
      {audiobook.authors.length > 0 && (
        <p className={styles.detailByline}>
          {audiobook.authors.map((a, i) => (
            <span key={a.id}>
              {i > 0 && ", "}
              {a.peopleSlug ? (
                <Link to={`/people/${a.peopleSlug}`}>{a.name}</Link>
              ) : (
                <Link
                  to={`/audiobooks/library?author=${encodeURIComponent(a.name)}`}
                >
                  {a.name}
                </Link>
              )}
            </span>
          ))}
        </p>
      )}
      {audiobook.narrators.length > 0 && (
        <p className={styles.detailByline}>
          {audiobook.narrators.map((n, i) => (
            <span key={n.id}>
              {i > 0 && ", "}
              {n.peopleSlug ? (
                <Link to={`/people/${n.peopleSlug}`}>{n.name}</Link>
              ) : (
                <Link
                  to={`/audiobooks/library?narrator=${encodeURIComponent(n.name)}`}
                >
                  {n.name}
                </Link>
              )}
            </span>
          ))}
        </p>
      )}
      {audiobook.series && (
        <p className={styles.detailSeries}>
          <Link to={`/audiobooks/library?series=${audiobook.series.id}`}>
            {audiobook.series.name}
            {audiobook.series.position != null &&
              ` #${audiobook.series.position}`}
          </Link>
        </p>
      )}
      {runtime != null && runtime > 0 && (
        <p className={styles.detailByline}>
          {t("runtime")}:{" "}
          {t("runtimeValue", {
            minutes: Math.floor(Math.round(runtime) / 60),
            seconds: Math.round(runtime) % 60,
          })}
        </p>
      )}
      {progressPct != null && (
        <div className={styles.detailProgress}>
          <StatusIndicator
            label={t("progressPercent", { percent: progressPct })}
            role="active"
            variant="dot"
          />
          <MediaProgress
            fraction={progressPct / 100}
            label={t("progressPercent", { percent: progressPct })}
            className={styles.progressBar}
            fillClassName={styles.progressFill}
          />
        </div>
      )}
      <AudiobookActions
        audiobook={audiobook}
        primaryRepresentationId={primaryRepresentationId}
        hasProgress={hasProgress}
        sessionActive={sessionActive}
        isPlaying={isPlaying}
        isPaused={isPaused}
        startingPlayback={startingPlayback}
        onPlay={onPlay}
        onFavoriteToggle={onFavoriteToggle}
        onDownload={onDownload}
        downloadLabel={downloadLabel}
        downloadDisabled={downloadDisabled}
      />
      <ButtonLink to={audiobookEditPath(audiobook.slug)}>
        {t("editMetadata")}
      </ButtonLink>
    </WorkIdentity>
  );
}
