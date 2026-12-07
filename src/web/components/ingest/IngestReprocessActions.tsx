import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../app/auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../app/api";
import { Button } from "../primitives";

export function IngestReprocessActions({ id }: { id: string }) {
  const { t } = useTranslation("ingest");
  const canRetry = usePermission(PERMISSIONS.INGEST_RETRY),
    canWrite = usePermission(PERMISSIONS.INGEST_WRITE);
  const [operation, setOperation] = useState("metadata"),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  if (!canRetry || !canWrite) return null;
  async function submit() {
    setBusy(true);
    try {
      await api(`/ingest/items/${id}/reprocess`, {
        method: "POST",
        body: JSON.stringify({ operation }),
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
          {(["metadata", "conversion", "organization", "storage"] as const).map(
            (value) => (
              <option key={value} value={value}>
                {t(`reprocess_${value}`)}
              </option>
            ),
          )}
        </select>
      </label>
      <Button type="button" disabled={busy} onClick={() => void submit()}>
        {t("reprocess")}
      </Button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
