import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { VocabularyTermDto } from "@shared/metadata-formatting";
import { api } from "../../../app/api";
import { usePermission } from "../../../app/auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { flattenTerms } from "./VocabularyTree";
import styles from "../../../app/pages/admin/admin-configuration.module.css";
type Impact = {
  term: VocabularyTermDto;
  ratingReference: boolean;
  canDelete: boolean;
  relationshipsPreserved: boolean;
};
export function VocabularySafetyPanel({
  terms,
  reload,
}: {
  terms: VocabularyTermDto[];
  reload: () => Promise<void>;
}) {
  const { t } = useTranslation("metadata");
  const canWrite = usePermission(PERMISSIONS.METADATA_FORMATTING_WRITE);
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [impact, setImpact] = useState<Impact | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const flat = flattenTerms(terms);
  async function preview() {
    setBusy(true);
    setImpact(null);
    try {
      setImpact(
        (
          await api<{ data: Impact }>(
            `/metadata/formatting/terms/${source}/impact`,
          )
        ).data,
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("saveError"));
    } finally {
      setBusy(false);
    }
  }
  async function merge() {
    setBusy(true);
    try {
      await api(`/metadata/formatting/terms/${source}/merge`, {
        method: "POST",
        body: JSON.stringify({ targetId: target }),
      });
      setImpact(null);
      setSource("");
      await reload();
      setMessage(t("saveSuccess"));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("saveError"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>{t("waveB.vocabularyImpact")}</summary>
      <div className={styles.stack}>
        <p>{t("waveB.mergeHelp")}</p>
        <label className={styles.field}>
          {t("waveB.sourceTerm")}
          <select
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setImpact(null);
            }}
          >
            <option value="">—</option>
            {flat.map((term) => (
              <option key={term.id} value={term.id}>
                {term.name}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          {t("waveB.targetTerm")}
          <select
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setImpact(null);
            }}
          >
            <option value="">—</option>
            {flat
              .filter((term) => term.id !== source)
              .map((term) => (
                <option key={term.id} value={term.id}>
                  {term.name}
                </option>
              ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!source || busy}
          onClick={() => void preview()}
        >
          {t("waveB.previewImpact")}
        </button>
        {impact && (
          <>
            <p>
              {t("waveB.termImpact", {
                usage: impact.term.usageCount,
                aliases: impact.term.aliases.length,
                children: impact.term.children.length,
                ratings: String(impact.ratingReference),
              })}
            </p>
            <button
              type="button"
              disabled={!canWrite || !target || !impact.canDelete || busy}
              onClick={() => void merge()}
            >
              {t("waveB.merge")}
            </button>
          </>
        )}
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  );
}
