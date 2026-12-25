import { useCallback, useEffect, useState } from "react";
import type { LibraryWatchRoot } from "@shared/intake";
import { api } from "../../../app/api";
import { usePermission } from "../../../app/auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { Button, Select, TextField, Switch } from "../../primitives";
import { FormField } from "../../ui";
import { EmptyState, LoadingState } from "../../states";
import storageStyles from "../../../app/pages/admin/admin-storage.module.css";

interface StorageOption {
  id: string;
  name: string;
}

interface LibraryOption {
  id: string;
  name: string;
}

export function IngestSourcesSection({
  storageLocations,
}: {
  storageLocations: StorageOption[];
}) {
  const canWrite = usePermission(PERMISSIONS.INGEST_WRITE);
  const [roots, setRoots] = useState<LibraryWatchRoot[] | null>(null);
  const [libraries, setLibraries] = useState<LibraryOption[]>([]);
  const [creating, setCreating] = useState(false);
  const [storageLocationId, setStorageLocationId] = useState(
    storageLocations[0]?.id ?? "",
  );
  const [targetLibraryId, setTargetLibraryId] = useState("");
  const [relativePath, setRelativePath] = useState("");
  const [mode, setMode] = useState<"watch" | "scan">("watch");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [rootsRes, libsRes] = await Promise.all([
      api<{ data: LibraryWatchRoot[] }>("/intake/watch-roots"),
      api<{ data: LibraryOption[] }>("/libraries"),
    ]);
    setRoots(rootsRes.data);
    setLibraries(libsRes.data);
    setTargetLibraryId((prev) => prev || libsRes.data[0]?.id || "");
  }, []);

  useEffect(() => {
    void load().catch(() => setRoots([]));
  }, [load]);

  async function handleCreate() {
    if (!storageLocationId || !targetLibraryId) return;
    setBusyId("create");
    setMessage(null);
    try {
      await api("/intake/watch-roots", {
        method: "POST",
        body: JSON.stringify({
          storageLocationId,
          targetLibraryId,
          relativePath,
          mode,
          enabled: true,
        }),
      });
      setCreating(false);
      setRelativePath("");
      await load();
      setMessage("Folder source saved.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleScan(id: string) {
    setBusyId(id);
    setMessage(null);
    try {
      const res = await api<{
        data: { discovered: number; registered: number; duplicates: number };
      }>(`/intake/watch-roots/${id}/scan`, { method: "POST" });
      setMessage(
        `Scan finished: ${res.data.registered} registered, ${res.data.duplicates} duplicates (${res.data.discovered} discovered).`,
      );
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggle(root: LibraryWatchRoot, enabled: boolean) {
    setBusyId(root.id);
    try {
      await api(`/intake/watch-roots/${root.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      });
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    setBusyId(id);
    try {
      await api(`/intake/watch-roots/${id}`, { method: "DELETE" });
      await load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className={storageStyles.ingestSourcesSection}>
      <div className={storageStyles.sectionHeader}>
        <div>
          <h2>Folder Scans & Watched Folders</h2>
          <p>
            Configure storage directories to scan manually or watch for new
            media using the lightweight registration path.
          </p>
        </div>
        {canWrite && !creating && (
          <Button variant="primary" onPress={() => setCreating(true)}>
            Add folder source
          </Button>
        )}
      </div>

      {message && <p role="status">{message}</p>}

      {creating && (
        <div className={storageStyles.inlineForm}>
          <FormField htmlFor="watch-root-storage" label="Storage mount">
            <Select
              id="watch-root-storage"
              value={storageLocationId}
              onChange={(e) => setStorageLocationId(e.target.value)}
            >
              {storageLocations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </FormField>

          <FormField htmlFor="watch-root-library" label="Target library">
            <Select
              id="watch-root-library"
              value={targetLibraryId}
              onChange={(e) => setTargetLibraryId(e.target.value)}
            >
              {libraries.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </FormField>

          <TextField
            id="watch-root-path"
            label="Subfolder (optional)"
            value={relativePath}
            onChange={(e) => setRelativePath(e.target.value)}
            placeholder="e.g. incoming/books"
          />

          <FormField htmlFor="watch-root-mode" label="Mode">
            <Select
              id="watch-root-mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as "watch" | "scan")}
            >
              <option value="watch">Watched folder</option>
              <option value="scan">Manual scan only</option>
            </Select>
          </FormField>

          <div className={storageStyles.formActions}>
            <Button
              variant="primary"
              isDisabled={
                busyId === "create" || !storageLocationId || !targetLibraryId
              }
              onPress={() => void handleCreate()}
            >
              Save
            </Button>
            <Button onPress={() => setCreating(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {roots === null ? (
        <LoadingState />
      ) : roots.length === 0 ? (
        <EmptyState
          title="No folder sources configured"
          detail="Add a watched or manual-scan folder to discover media directly from configured storage mounts."
        />
      ) : (
        <ul>
          {roots.map((root) => (
            <li key={root.id} className={storageStyles.sourceRow}>
              <div>
                <strong>
                  {storageLocations.find((s) => s.id === root.storageLocationId)
                    ?.name ?? root.storageLocationId}
                  {root.relativePath ? ` / ${root.relativePath}` : ""}
                </strong>
                <span>
                  {" "}
                  →{" "}
                  {libraries.find((l) => l.id === root.targetLibraryId)?.name ??
                    root.targetLibraryId}{" "}
                  ({root.mode})
                </span>
              </div>
              <div className={storageStyles.formActions}>
                {canWrite && (
                  <>
                    <Switch
                      isSelected={root.enabled}
                      isDisabled={busyId === root.id}
                      onChange={(v) => void handleToggle(root, v)}
                    >
                      Enabled
                    </Switch>
                    <Button
                      isDisabled={busyId === root.id}
                      onPress={() => void handleScan(root.id)}
                    >
                      Scan now
                    </Button>
                    <Button
                      isDisabled={busyId === root.id}
                      onPress={() => void handleDelete(root.id)}
                    >
                      Remove
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
