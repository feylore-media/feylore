import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../app/auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../app/api";
import { Button } from "../primitives";

export function IngestReprocessActions({ id }: { id: string }) {
  const { t } = useTranslation("ingest");
  const canRetry = usePermission(PERMISSIONS.INGEST_RETRY),
    canWrite = usePermission(PERMISSIONS.INGEST_WRITE);
  const canConfigure = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [destinations, setDestinations] = useState<
      { id: string; name: string }[]
    >([]),
    [destination, setDestination] = useState(""),
    [companion, setCompanion] = useState("");
  useEffect(() => {
    let active = true;
    if (canConfigure)
      void api<{ data: { id: string; name: string }[] }>(
        `/ingest/items/${id}/destinations`,
      )
        .then((r) => {
          if (active) setDestinations(r.data);
        })
        .catch(() => {
          if (active) setDestinations([]);
        });
    return () => {
      active = false;
    };
  }, [id, canConfigure]);
  const [operation, setOperation] = useState("metadata"),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  if (!canRetry || !canWrite) return null;
  async function submit() {
    setBusy(true);
    try {
      await api(`/ingest/items/${id}/reprocess`, {
        method: "POST",
        body: JSON.stringify({
          operation,
          ...(operation === "enhancement"
            ? { audiobookRepresentationId: companion }
            : {}),
          ...(canConfigure &&
          destination &&
          ["storage", "organization"].includes(operation)
            ? {
                override: {
                  storage: {
                    operation: "copy",
                    retention: { mode: "preserve" },
                    destinationStorageLocationId: destination,
                  },
                },
              }
            : {}),
        }),
      });
      setMessage(t("reprocessQueued"));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("reprocessFailed"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <label>
        {t("reprocessOperation")}
        <select
          value={operation}
          disabled={busy}
          onChange={(event) => setOperation(event.target.value)}
        >
          {(
            [
              "metadata",
              "conversion",
              "enhancement",
              "organization",
              "storage",
            ] as const
          ).map((value) => (
            <option key={value} value={value}>
              {t(`reprocess_${value}`)}
            </option>
          ))}
        </select>
      </label>
      {operation === "enhancement" && (
        <label>
          {t("reportCompanion")}
          <input
            value={companion}
            onChange={(e) => setCompanion(e.target.value)}
          />
        </label>
      )}
      {canConfigure && ["storage", "organization"].includes(operation) && (
        <label>
          {t("reportDestination")}
          <select
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
          >
            <option value="">{t("reportDefaultDestination")}</option>
            {destinations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <span>{t("reportDestinationHelp")}</span>
        </label>
      )}
      <Button type="button" disabled={busy} onClick={() => void submit()}>
        {t("reprocess")}
      </Button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
