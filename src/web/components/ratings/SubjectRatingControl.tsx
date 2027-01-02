import { useCallback, useEffect, useMemo, useState } from "react";
import {
  calculateWeightedCanonicalScore,
  displayOnSimpleScale,
  type RatingModuleId,
  type RatingTemplatePublic,
  type SimpleRatingScale,
  type SubjectRatingSummary,
  type UserExperienceAttributePublic,
  type UserRatingEventPublic,
  type UserRatingPreferences,
} from "@shared/user-ratings";
import { api } from "../../app/api";
import { Button, Input, Select } from "../primitives";
import { Slider } from "../ui/Slider";
import { RatingRadarChart } from "./RatingRadarChart";
import { SimpleRatingInput } from "./SimpleRatingInput";
import styles from "./subject-rating.module.css";

interface SubjectRatingControlProps {
  subjectType:
    | "movie"
    | "show"
    | "tv_episode"
    | "book"
    | "comic"
    | "audiobook"
    | "album"
    | "track"
    | "podcast"
    | "podcast_episode";
  subjectId: string;
  moduleId: RatingModuleId;
  genres?: string[];
  compact?: boolean;
}

const NONFICTION_GENRES = new Set([
  "nonfiction",
  "non-fiction",
  "biography",
  "memoir",
  "history",
  "essays",
  "science",
  "philosophy",
  "reference",
]);

const DEFAULT_EXPERIENCE_PRESETS: ReadonlyArray<{
  key: string;
  label: string;
  scaleMax: number;
  applicableModules?: readonly string[];
  applicableGenres?: readonly string[];
}> = [
  {
    key: "spice",
    label: "Spice Level",
    scaleMax: 5,
    applicableModules: ["books", "audiobooks", "comics"],
    applicableGenres: ["romance", "erotica", "romantasy"],
  },
  {
    key: "darkness",
    label: "Darkness",
    scaleMax: 5,
    applicableModules: ["books", "audiobooks", "comics", "movies", "tv"],
  },
  {
    key: "emotional_intensity",
    label: "Emotional Intensity",
    scaleMax: 5,
  },
  { key: "pacing", label: "Pacing", scaleMax: 5 },
];

export function SubjectRatingControl({
  subjectType,
  subjectId,
  moduleId,
  genres,
  compact = false,
}: SubjectRatingControlProps) {
  const [prefs, setPrefs] = useState<UserRatingPreferences | null>(null);
  const [summary, setSummary] = useState<SubjectRatingSummary | null>(null);
  const [templates, setTemplates] = useState<RatingTemplatePublic[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");
  const [scores, setScores] = useState<Record<string, number>>({});
  const [manualOverride, setManualOverride] = useState<string>("");
  const [forceShowWhenDisabled, setForceShowWhenDisabled] = useState(false);
  const [showExperienceAttrs, setShowExperienceAttrs] = useState(false);
  const [expAttrs, setExpAttrs] = useState<Record<string, number>>({});
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<UserRatingEventPublic[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [prefsRes, summaryRes, tplRes, attrRes, histRes] =
        await Promise.all([
          api<{ data: UserRatingPreferences }>("/account/rating-preferences"),
          api<{ data: SubjectRatingSummary }>(
            `/ratings/${encodeURIComponent(subjectType)}/${encodeURIComponent(subjectId)}`,
          ),
          api<{ data: RatingTemplatePublic[] }>(
            `/rating-templates?moduleId=${encodeURIComponent(moduleId)}`,
          ),
          api<{ data: UserExperienceAttributePublic[] }>(
            `/ratings/${encodeURIComponent(subjectType)}/${encodeURIComponent(subjectId)}/experience-attributes`,
          ).catch(() => ({ data: [] as UserExperienceAttributePublic[] })),
          api<{ data: UserRatingEventPublic[] }>(
            `/ratings/${encodeURIComponent(subjectType)}/${encodeURIComponent(subjectId)}/history`,
          ).catch(() => ({ data: [] as UserRatingEventPublic[] })),
        ]);
      setPrefs(prefsRes.data);
      setSummary(summaryRes.data);
      const tpls = tplRes.data ?? [];
      setTemplates(tpls);
      const attrMap: Record<string, number> = {};
      for (const a of attrRes.data ?? []) {
        if (a.valueNumber != null) attrMap[a.key] = a.valueNumber;
      }
      setExpAttrs(attrMap);
      setHistory(histRes.data ?? []);

      const override = prefsRes.data.moduleOverrides?.[moduleId];
      const effectiveMode = override?.mode ?? prefsRes.data.mode;
      const adv = summaryRes.data.userRating?.advanced;
      if (adv) {
        setSelectedTemplateId(adv.templateId);
        setScores(adv.criteriaScores);
        setManualOverride(
          adv.manualOverrideCanonicalScore != null
            ? String(
                Math.round((adv.manualOverrideCanonicalScore / 10) * 10) / 10,
              )
            : "",
        );
        setShowAdvanced(true);
      } else {
        const inferredNonfiction =
          moduleId === "books" &&
          (genres ?? []).some((g) =>
            NONFICTION_GENRES.has(g.trim().toLowerCase()),
          );
        const inferredTpl = inferredNonfiction
          ? tpls.find((t) => t.name === "Classic CAWPILE (Nonfiction)")
          : undefined;
        const defaultTpl =
          inferredTpl ??
          tpls.find(
            (t) =>
              t.id ===
              (override?.templateId ?? prefsRes.data.defaultTemplateId),
          ) ??
          tpls.find((t) => t.isDefault) ??
          tpls[0];
        if (defaultTpl) {
          setSelectedTemplateId(defaultTpl.id);
          const initial: Record<string, number> = {};
          for (const c of defaultTpl.criteria) {
            initial[c.key] = Math.round((c.minScore + c.maxScore) / 2);
          }
          setScores(initial);
        }
        setShowAdvanced(effectiveMode === "advanced");
      }
    } catch {
      // Graceful fallback
    }
  }, [subjectType, subjectId, moduleId, genres]);

  const saveExperienceAttributes = async () => {
    setBusy(true);
    try {
      const payload = DEFAULT_EXPERIENCE_PRESETS.filter(
        (p) => expAttrs[p.key] != null && expAttrs[p.key] > 0,
      ).map((p) => ({
        key: p.key,
        label: p.label,
        valueNumber: expAttrs[p.key],
        scaleMax: p.scaleMax,
      }));
      await api(
        `/ratings/${encodeURIComponent(subjectType)}/${encodeURIComponent(subjectId)}/experience-attributes`,
        { method: "PUT", body: JSON.stringify({ attributes: payload }) },
      );
      await load();
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const effectiveMode =
    prefs?.moduleOverrides?.[moduleId]?.mode ?? prefs?.mode ?? "simple";
  const effectiveScale: SimpleRatingScale =
    prefs?.moduleOverrides?.[moduleId]?.simpleScale ??
    prefs?.simpleScale ??
    "5_star_half";

  const fictionCawpile = useMemo(
    () => templates.find((t) => t.name === "Classic CAWPILE"),
    [templates],
  );
  const nonfictionCawpile = useMemo(
    () => templates.find((t) => t.name === "Classic CAWPILE (Nonfiction)"),
    [templates],
  );

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) ?? templates[0],
    [templates, selectedTemplateId],
  );

  const liveCanonical = useMemo(() => {
    if (!activeTemplate) return 0;
    return calculateWeightedCanonicalScore(activeTemplate.criteria, scores);
  }, [activeTemplate, scores]);

  const saveSimple = async (value: number) => {
    setBusy(true);
    try {
      const res = await api<{ data: SubjectRatingSummary }>(
        `/ratings/${encodeURIComponent(subjectType)}/${encodeURIComponent(subjectId)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            mode: "simple",
            scale: effectiveScale,
            value,
          }),
        },
      );
      setSummary(res.data);
    } finally {
      setBusy(false);
    }
  };

  const saveAdvanced = async () => {
    if (!activeTemplate) return;
    setBusy(true);
    try {
      const overrideNum = manualOverride.trim()
        ? Math.max(0, Math.min(100, Number(manualOverride) * 10))
        : null;
      const res = await api<{ data: SubjectRatingSummary }>(
        `/ratings/${encodeURIComponent(subjectType)}/${encodeURIComponent(subjectId)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            mode: "advanced",
            templateId: activeTemplate.id,
            criteriaScores: scores,
            manualOverrideCanonicalScore:
              overrideNum !== null && Number.isFinite(overrideNum)
                ? overrideNum
                : null,
          }),
        },
      );
      setSummary(res.data);
    } finally {
      setBusy(false);
    }
  };

  const clearRating = async () => {
    setBusy(true);
    try {
      await api(
        `/ratings/${encodeURIComponent(subjectType)}/${encodeURIComponent(subjectId)}`,
        { method: "DELETE" },
      );
      await load();
    } finally {
      setBusy(false);
    }
  };

  const userDisplay = summary?.userRating
    ? displayOnSimpleScale(summary.userRating.canonicalScore, effectiveScale)
    : null;
  const aggDisplay =
    summary?.aggregate.averageCanonicalScore != null
      ? displayOnSimpleScale(
          summary.aggregate.averageCanonicalScore,
          effectiveScale,
        )
      : null;

  if (compact) {
    return (
      <div className={styles.compactBar} aria-label="Your rating">
        <SimpleRatingInput
          scale={effectiveScale}
          value={userDisplay?.value ?? null}
          disabled={busy}
          onChange={(val) => void saveSimple(val)}
        />
        {summary?.userRating && (
          <Button
            type="button"
            variant="subtle"
            size="sm"
            disabled={busy}
            onClick={() => void clearRating()}
          >
            Clear
          </Button>
        )}
      </div>
    );
  }

  if (
    effectiveMode === "disabled" &&
    !summary?.userRating &&
    !forceShowWhenDisabled
  ) {
    if (compact) return null;
    return (
      <section className={styles.container} aria-label="Your rating">
        <div className={styles.headerRow}>
          <span className={styles.aggregate}>
            Numerical ratings are disabled for this library. Favorites and
            reviews remain available.
          </span>
          <Button
            type="button"
            variant="subtle"
            size="sm"
            onClick={() => setForceShowWhenDisabled(true)}
          >
            Rate this item
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.container} aria-label="Your rating">
      <div className={styles.headerRow}>
        <div>
          <h2 className={styles.heading}>
            Your Rating{userDisplay ? `: ${userDisplay.formatted}` : ""}
          </h2>
          {aggDisplay && summary && summary.aggregate.count > 0 && (
            <div className={styles.aggregate}>
              Community: {aggDisplay.formatted} ({summary.aggregate.count}{" "}
              {summary.aggregate.count === 1 ? "rating" : "ratings"})
            </div>
          )}
        </div>
        <div className={styles.secondaryActions}>
          {showAdvanced &&
            moduleId === "books" &&
            fictionCawpile &&
            nonfictionCawpile && (
              <>
                <Button
                  type="button"
                  variant={
                    activeTemplate?.id === fictionCawpile.id
                      ? "primary"
                      : "subtle"
                  }
                  size="sm"
                  onClick={() => setSelectedTemplateId(fictionCawpile.id)}
                >
                  Fiction
                </Button>
                <Button
                  type="button"
                  variant={
                    activeTemplate?.id === nonfictionCawpile.id
                      ? "primary"
                      : "subtle"
                  }
                  size="sm"
                  onClick={() => setSelectedTemplateId(nonfictionCawpile.id)}
                >
                  Nonfiction
                </Button>
              </>
            )}
          {templates.length > 0 && (
            <Button
              type="button"
              variant="subtle"
              size="sm"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
            >
              {showAdvanced ? "Simple Mode" : "Advanced"}
            </Button>
          )}
          {summary?.userRating && (
            <Button
              type="button"
              variant="subtle"
              size="sm"
              disabled={busy}
              onClick={() => void clearRating()}
            >
              Clear
            </Button>
          )}
        </div>
      </div>

      {!showAdvanced ? (
        <SimpleRatingInput
          scale={effectiveScale}
          value={userDisplay?.value ?? null}
          disabled={busy}
          onChange={(val) => void saveSimple(val)}
        />
      ) : (
        activeTemplate && (
          <div className={styles.advancedGrid}>
            <div className={styles.criteriaList}>
              <label className={styles.fieldStack}>
                <span className={styles.meta}>Template</span>
                <Select
                  value={activeTemplate.id}
                  onChange={(e) => {
                    const next = templates.find((t) => t.id === e.target.value);
                    if (!next) return;
                    setSelectedTemplateId(next.id);
                    const nextScores: Record<string, number> = {};
                    for (const c of next.criteria) {
                      nextScores[c.key] =
                        scores[c.key] ??
                        Math.round((c.minScore + c.maxScore) / 2);
                    }
                    setScores(nextScores);
                  }}
                >
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} (v{tpl.versionNumber})
                    </option>
                  ))}
                </Select>
              </label>

              {activeTemplate.criteria.map((c) => (
                <Slider
                  key={c.key}
                  label={`${c.name}${c.weight !== 1 ? ` (${c.weight}×)` : ""}`}
                  minValue={c.minScore}
                  maxValue={c.maxScore}
                  step={0.5}
                  value={scores[c.key] ?? c.minScore}
                  formatValue={(v) => `${v}/${c.maxScore}`}
                  onChange={(v) =>
                    setScores((prev) => ({ ...prev, [c.key]: v }))
                  }
                />
              ))}

              <label className={styles.fieldStack}>
                <span className={styles.meta}>
                  Manual overall override (1–10, optional)
                </span>
                <Input
                  type="number"
                  min={1}
                  max={10}
                  step={0.1}
                  placeholder="Auto-calculated"
                  value={manualOverride}
                  onChange={(e) => setManualOverride(e.target.value)}
                />
              </label>

              <div className={styles.secondaryActions}>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void saveAdvanced()}
                >
                  Save Breakdown
                </Button>
              </div>
            </div>

            <div className={styles.chartWrap}>
              <RatingRadarChart
                criteria={activeTemplate.criteria}
                scores={scores}
                size={210}
              />
              <div className={styles.summaryScore}>
                {liveCanonical != null
                  ? displayOnSimpleScale(liveCanonical, effectiveScale)
                      .formatted
                  : "—"}
              </div>
              <span className={styles.meta}>
                Calculated:{" "}
                {liveCanonical != null
                  ? `${(liveCanonical / 10).toFixed(2)}/10`
                  : "—"}
              </span>
            </div>
          </div>
        )
      )}

      <div
        className={styles.secondaryActions}
        style={{ marginTop: "var(--space-3)" }}
      >
        <Button
          type="button"
          variant="subtle"
          size="sm"
          onClick={() => setShowExperienceAttrs((v) => !v)}
          aria-expanded={showExperienceAttrs}
        >
          Experience Attributes
        </Button>
        {history.length > 0 && (
          <Button
            type="button"
            variant="subtle"
            size="sm"
            onClick={() => setShowHistory((v) => !v)}
            aria-expanded={showHistory}
          >
            History ({history.length})
          </Button>
        )}
      </div>

      {showExperienceAttrs && (
        <div
          style={{
            marginTop: "var(--space-3)",
            paddingTop: "var(--space-3)",
            borderTop: "1px solid var(--color-divider)",
            display: "grid",
            gap: "var(--space-2)",
          }}
        >
          <span className={styles.meta}>
            Descriptive experience attributes (do not affect numerical rating)
          </span>
          {DEFAULT_EXPERIENCE_PRESETS.filter((preset) => {
            if (!preset.applicableModules && !preset.applicableGenres) {
              return true;
            }
            const modMatch =
              preset.applicableModules?.includes(moduleId) ?? false;
            const genreMatch =
              preset.applicableGenres &&
              (genres ?? []).some((g) =>
                preset.applicableGenres!.includes(g.trim().toLowerCase()),
              );
            return Boolean(modMatch || genreMatch);
          }).map((preset) => (
            <Slider
              key={preset.key}
              label={preset.label}
              minValue={0}
              maxValue={preset.scaleMax}
              step={0.5}
              value={expAttrs[preset.key] ?? 0}
              formatValue={(v) => (v > 0 ? `${v}/${preset.scaleMax}` : "Unset")}
              onChange={(v) =>
                setExpAttrs((prev) => ({ ...prev, [preset.key]: v }))
              }
            />
          ))}
          <div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => void saveExperienceAttributes()}
            >
              Save Experience Attributes
            </Button>
          </div>
        </div>
      )}

      {showHistory && history.length > 0 && (
        <ul
          style={{
            marginTop: "var(--space-3)",
            paddingTop: "var(--space-3)",
            borderTop: "1px solid var(--color-divider)",
            listStyle: "none",
            paddingLeft: 0,
            display: "grid",
            gap: "var(--space-1)",
            fontSize: "0.82rem",
          }}
        >
          {history.map((ev) => (
            <li key={ev.id}>
              <strong>{ev.eventType.replace("_", " ")}</strong>
              {ev.canonicalScore != null
                ? ` · ${displayOnSimpleScale(ev.canonicalScore, effectiveScale).formatted}`
                : " · cleared"}{" "}
              <span className={styles.meta}>
                ({ev.recordedAt.slice(0, 10)})
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
