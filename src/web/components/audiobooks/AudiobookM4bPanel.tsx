import { useCallback, useEffect, useState } from "react";
import { PERMISSIONS } from "@shared/permissions";
import type { AudiobookDetail } from "@shared/audiobooks";
import { api } from "../../app/api";
import { usePermission } from "../../app/auth-context";
import { Button, Input } from "../primitives";
import { Badge, Tag } from "../ui";
import { Icon } from "../icons/Icon";
import { UiDownloadIcon, UiRefreshIcon } from "../icons/ui-icons";
import styles from "./audiobooks.module.css";

interface M4bStatusData {
  audiobookId: string;
  representationId: string;
  format: string;
  fileCount: number;
  sourcePlayable: boolean;
  chapters: Array<{ title: string; startSeconds: number; endSeconds?: number }>;
  snapshots: Array<{
    id: string;
    createdAt: string;
    action: string;
    representationId: string;
    fileId: string;
  }>;
  jobs: Array<{
    id: string;
    status: string;
    errorMessage: string | null;
    createdAt: string;
  }>;
}

export function AudiobookM4bPanel({
  audiobook,
  representationId,
  onReload,
}: {
  audiobook: AudiobookDetail;
  representationId: string | null;
  onReload: () => void;
}) {
  const canWrite = usePermission(PERMISSIONS.AUDIOBOOKS_WRITE);
  const canProcess = usePermission(PERMISSIONS.INGEST_WRITE);
  const canDownload = usePermission(PERMISSIONS.DOWNLOADS_MANAGE);
  const [status, setStatus] = useState<M4bStatusData | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [chapterTitle, setChapterTitle] = useState("");
  const [chapterStart, setChapterStart] = useState("0");

  const load = useCallback(async () => {
    if (!representationId) return;
    try {
      const res = await api<{ data: M4bStatusData }>(
        `/audiobooks/${encodeURIComponent(audiobook.slug)}/representations/${encodeURIComponent(representationId)}/m4b`,
      );
      setStatus(res.data);
    } catch {
      // Ignore non-critical status load failures
    }
  }, [audiobook.slug, representationId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!representationId || !status) return null;

  const isM4b = status.format.toLowerCase() === "m4b";
  const canManageM4b = canWrite && canProcess;

  async function triggerConvert() {
    if (!representationId) return;
    setBusy(true);
    setMessage(null);
    try {
      await api(
        `/audiobooks/${encodeURIComponent(audiobook.slug)}/representations/${encodeURIComponent(representationId)}/m4b/convert`,
        { method: "POST" },
      );
      setMessage("M4B packaging queued. Original audio remains playable.");
      await load();
      onReload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Conversion failed");
    } finally {
      setBusy(false);
    }
  }

  async function triggerWriteChapter() {
    if (!representationId || !chapterTitle.trim()) return;
    setBusy(true);
    setMessage(null);
    try {
      const nextChapters = [
        ...(status?.chapters ?? []),
        {
          title: chapterTitle.trim(),
          startSeconds: Math.max(0, Number(chapterStart) || 0),
        },
      ];
      await api(
        `/audiobooks/${encodeURIComponent(audiobook.slug)}/representations/${encodeURIComponent(representationId)}/m4b/write`,
        {
          method: "POST",
          body: JSON.stringify({ chapters: nextChapters }),
        },
      );
      setChapterTitle("");
      setMessage("M4B chapter/metadata write-back queued.");
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Write-back failed");
    } finally {
      setBusy(false);
    }
  }

  async function triggerRestore(snapshotId: string) {
    if (!representationId) return;
    setBusy(true);
    setMessage(null);
    try {
      await api(
        `/audiobooks/${encodeURIComponent(audiobook.slug)}/representations/${encodeURIComponent(representationId)}/m4b/restore`,
        {
          method: "POST",
          body: JSON.stringify({ snapshotId }),
        },
      );
      setMessage("Snapshot restore queued.");
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Restore failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.detailSection}>
      <h2 className={styles.detailSectionTitle}>
        M4B Packaging &amp; Chapters
      </h2>
      <div className={styles.formatRow}>
        <Badge role="neutral" variant="soft">
          {status.format.toUpperCase()} · {status.fileCount} file(s)
        </Badge>
        <Tag role="neutral" variant="outline">
          {status.chapters.length} chapter(s)
        </Tag>
        {isM4b && canDownload && (
          <a
            href={`/api/v1/audiobooks/${encodeURIComponent(audiobook.slug)}/representations/${encodeURIComponent(representationId)}/export.m4b`}
            className={styles.expandBtn}
          >
            <Icon icon={UiDownloadIcon} size="sm" /> Export M4B
          </a>
        )}
        {canManageM4b && !isM4b && (
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => void triggerConvert()}
          >
            Package as M4B
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="subtle"
          onClick={() => void load()}
          aria-label="Refresh M4B status"
        >
          <Icon icon={UiRefreshIcon} size="sm" />
        </Button>
      </div>

      {canManageM4b && isM4b && (
        <div className={styles.formatRow}>
          <Input
            value={chapterTitle}
            onChange={(e) => setChapterTitle(e.target.value)}
            placeholder="New chapter title..."
          />
          <Input
            type="number"
            min={0}
            value={chapterStart}
            onChange={(e) => setChapterStart(e.target.value)}
            placeholder="Start (s)"
          />
          <Button
            type="button"
            size="sm"
            disabled={busy || !chapterTitle.trim()}
            onClick={() => void triggerWriteChapter()}
          >
            Write Chapter to M4B
          </Button>
        </div>
      )}

      {canManageM4b && status.snapshots.length > 0 && (
        <div className={styles.formatRow}>
          <span className={styles.cardMeta}>
            Snapshots: {status.snapshots.length}
          </span>
          <Button
            type="button"
            size="sm"
            variant="subtle"
            disabled={busy}
            onClick={() => void triggerRestore(status.snapshots[0]!.id)}
          >
            Restore Original
          </Button>
        </div>
      )}

      {message && (
        <p className={styles.cardMeta} role="status">
          {message}
        </p>
      )}
    </section>
  );
}
