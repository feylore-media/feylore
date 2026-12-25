import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../app/api";
import { usePermission } from "../../app/auth-context";
import { useJobPoll } from "../../app/useJobPoll";
import { Button } from "../primitives";
import styles from "./ingest.module.css";

interface Source {
  id: string;
  name: string;
  storageId: string;
  libraryId: string;
  library: string;
  route: string;
  limit: number;
}
interface FileRow {
  id: string;
  path: string;
}

export function IndexedImport() {
  const { t } = useTranslation("ingest");
  const canStorageRead = usePermission(PERMISSIONS.STORAGE_READ);
  const canIngestWrite = usePermission(PERMISSIONS.INGEST_WRITE);
  const canIngestRead = usePermission(PERMISSIONS.INGEST_READ);
  const canReadIndexed = canStorageRead && canIngestWrite && canIngestRead;
  const [roots, setRoots] = useState<Source[]>([]);
  const [id, setId] = useState("");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!canReadIndexed) return;
    const abort = new AbortController();
    void api<{ data: Source[] }>("/intake/indexed", { signal: abort.signal })
      .then(({ data }) => {
        if (!abort.signal.aborted) {
          setRoots(data);
          setId(data[0]?.id ?? "");
          setFailed(false);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [canReadIndexed, retry]);
  if (!canReadIndexed) return null;
  const root = roots.find((r) => r.id === id);
  if (failed)
    return (
      <p role="alert">
        {t("indexedError")}{" "}
        <Button onPress={() => setRetry((n) => n + 1)}>
          {t("indexedRefresh")}
        </Button>
      </p>
    );
  if (!root) return null;
  return (
    <section className={styles.addSection}>
      <h2 className={styles.addSectionTitle}>{t("indexedTitle")}</h2>
      <p className={styles.hint}>{t("indexedHelp")}</p>
      <label className={styles.indexField}>
        {t("indexedFolder")}
        <select value={id} onChange={(e) => setId(e.target.value)}>
          {roots.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} → {r.library}
            </option>
          ))}
        </select>
      </label>
      <Picker key={id} root={root} />
    </section>
  );
}

function Picker({ root }: { root: Source }) {
  const { t } = useTranslation("ingest");
  const canScan = usePermission(PERMISSIONS.STORAGE_SCAN);
  const [scan, setScan] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [pages, setPages] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [files, setFiles] = useState<FileRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [chosen, setChosen] = useState<FileRow[]>([]);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  const reload = () => {
    setPages([]);
    setRefresh((n) => n + 1);
  };
  const job = useJobPoll(scan, {
    onComplete: () => {
      setChosen([]);
      reload();
    },
  });
  const after = pages.at(-1);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setFiles([]);
    setNext(null);
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ rootId: root.id, q });
      if (after) params.set("after", after);
      void api<{ data: FileRow[]; next: string | null }>(
        "/intake/indexed?" + params,
        { signal: abort.signal },
      )
        .then((result) => {
          if (!abort.signal.aborted) {
            setFiles(result.data);
            setNext(result.next);
            setError(false);
          }
        })
        .catch(() => {
          if (!abort.signal.aborted) setError(true);
        })
        .finally(() => {
          if (!abort.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [root.id, q, after, refresh]);
  async function submit(mode: "scan" | "import") {
    setBusy(true);
    setError(false);
    setCount(0);
    try {
      if (mode === "scan") {
        const result = await api<{ data: { jobId: string } }>(
          "/storage/scans",
          {
            method: "POST",
            body: JSON.stringify({ storageLocationId: root.storageId }),
          },
        );
        setScan(result.data.jobId);
      } else {
        const result = await api<{ data: { items: unknown[] } }>(
          "/" + root.route + "/import",
          {
            method: "POST",
            body: JSON.stringify({
              targetLibraryId: root.libraryId,
              fileIds: chosen.map((f) => f.id),
            }),
          },
        );
        setCount(result.data.items.length);
        setChosen([]);
        reload();
      }
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const locked = busy || job.polling;
  function toggle(file: FileRow) {
    setChosen((old) =>
      old.some((f) => f.id === file.id)
        ? old.filter((f) => f.id !== file.id)
        : old.length < root.limit
          ? [...old, file]
          : old,
    );
  }
  return (
    <>
      <div className={styles.indexActions}>
        {canScan && (
          <Button disabled={locked} onPress={() => void submit("scan")}>
            {t(job.polling ? "indexedScanning" : "indexedScan")}
          </Button>
        )}
        <Button disabled={locked} onPress={reload}>
          {t("indexedRefresh")}
        </Button>
      </div>
      <label className={styles.indexField}>
        {t("indexedFilter")}
        <input
          type="search"
          maxLength={200}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPages([]);
          }}
        />
      </label>
      {error || job.status === "failed" || job.status === "cancelled" ? (
        <p role="alert">{t("indexedError")}</p>
      ) : null}
      {!loading && !error && !files.length && (
        <p role="status">{t("indexedEmpty")}</p>
      )}
      <div className={styles.indexFiles} aria-busy={loading}>
        {files.map((file) => {
          const checked = chosen.some((f) => f.id === file.id);
          return (
            <label key={file.id}>
              <input
                type="checkbox"
                disabled={locked || (!checked && chosen.length >= root.limit)}
                checked={checked}
                onChange={() => toggle(file)}
              />
              {file.path}
            </label>
          );
        })}
      </div>
      <div className={styles.indexActions}>
        {after && (
          <Button
            disabled={loading}
            onPress={() => setPages((p) => p.slice(0, -1))}
          >
            {t("indexedBack")}
          </Button>
        )}
        {next && (
          <Button
            disabled={loading}
            onPress={() => setPages((p) => [...p, next])}
          >
            {t("indexedNext")}
          </Button>
        )}
        {chosen.length > 0 && (
          <Button disabled={locked} onPress={() => setChosen([])}>
            {t("indexedClear")}
          </Button>
        )}
        <Button
          variant="primary"
          disabled={locked || chosen.length === 0}
          onPress={() => void submit("import")}
        >
          {t("indexedSubmit", { selected: chosen.length, limit: root.limit })}
        </Button>
      </div>
      {count > 0 && (
        <p role="status">
          {t("indexedQueued", { count })}{" "}
          <Link to="/activity/ingest">{t("viewActivity")}</Link>
        </p>
      )}
    </>
  );
}
