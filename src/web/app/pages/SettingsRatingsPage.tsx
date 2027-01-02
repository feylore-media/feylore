import { useCallback, useEffect, useMemo, useState } from "react";
import {
  calculateWeightedCanonicalScore,
  canonicalToStars,
  type RatingCriterion,
  type RatingModuleId,
  type RatingTemplatePublic,
  type SimpleRatingScale,
  type UserRatingMode,
  type UserRatingPreferences,
} from "@shared/user-ratings";
import { api, formatApiError } from "../api";
import { Button, Input, Select } from "../../components/primitives";
import { Badge, FormField, FormSection, Slider } from "../../components/ui";
import { LoadingState } from "../../components/states";
import { RatingRadarChart } from "../../components/ratings/RatingRadarChart";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
} from "../../components/settings/SettingsScaffold";
import styles from "./pages.module.css";

const OVERRIDE_MODULES: Array<{ id: RatingModuleId; label: string }> = [
  { id: "movies", label: "Movies" },
  { id: "tv", label: "Television" },
  { id: "books", label: "Books" },
  { id: "audiobooks", label: "Audiobooks" },
  { id: "music", label: "Music" },
];

const DEFAULT_NEW_CRITERIA: RatingCriterion[] = [
  {
    key: "story",
    name: "Story",
    description: "Plot, structure, and themes",
    weight: 1,
    minScore: 1,
    maxScore: 10,
    displayOrder: 0,
  },
  {
    key: "craft",
    name: "Craft",
    description: "Direction, visuals, and sound",
    weight: 1,
    minScore: 1,
    maxScore: 10,
    displayOrder: 1,
  },
  {
    key: "performances",
    name: "Performances",
    description: "Cast delivery and chemistry",
    weight: 1,
    minScore: 1,
    maxScore: 10,
    displayOrder: 2,
  },
  {
    key: "enjoyment",
    name: "Enjoyment",
    description: "Personal engagement and rewatchability",
    weight: 1.5,
    minScore: 1,
    maxScore: 10,
    displayOrder: 3,
  },
];

function slugKey(name: string, index: number): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || `criterion_${index + 1}`;
}

export function SettingsRatingsPage() {
  const [prefs, setPrefs] = useState<UserRatingPreferences | null>(null);
  const [templates, setTemplates] = useState<RatingTemplatePublic[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    null,
  );
  const [previewScores, setPreviewScores] = useState<Record<string, number>>(
    {},
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  // Custom template builder state
  const [creatingTemplate, setCreatingTemplate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newModuleId, setNewModuleId] = useState<RatingModuleId>("movies");
  const [newDescription, setNewDescription] = useState("");
  const [newCriteria, setNewCriteria] =
    useState<RatingCriterion[]>(DEFAULT_NEW_CRITERIA);

  const load = useCallback(async () => {
    try {
      const [prefRes, tplRes] = await Promise.all([
        api<{ data: UserRatingPreferences }>("/account/rating-preferences"),
        api<{ data: RatingTemplatePublic[] }>("/rating-templates"),
      ]);
      setPrefs(prefRes.data);
      const list = tplRes.data ?? [];
      setTemplates(list);
      setSelectedTemplateId((prev) =>
        prev && list.some((t) => t.id === prev) ? prev : (list[0]?.id ?? null),
      );
    } catch (err) {
      setFeedback({
        text: formatApiError(err, "Failed to load rating preferences"),
        isError: true,
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) ?? null,
    [templates, selectedTemplateId],
  );

  // Seed preview scores whenever the inspected template changes
  useEffect(() => {
    if (!selectedTemplate) return;
    const seeded: Record<string, number> = {};
    selectedTemplate.criteria.forEach((c, idx) => {
      seeded[c.key] = Math.min(c.maxScore, Math.max(c.minScore, 7 + (idx % 3)));
    });
    setPreviewScores(seeded);
  }, [selectedTemplate]);

  async function savePreferences() {
    if (!prefs) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api<{ data: UserRatingPreferences }>(
        "/account/rating-preferences",
        {
          method: "PUT",
          body: JSON.stringify(prefs),
        },
      );
      setPrefs(res.data);
      setFeedback({
        text: "Rating preferences saved. Existing ratings retain their full precision.",
        isError: false,
      });
    } catch (err) {
      setFeedback({
        text: formatApiError(err, "Failed to save rating preferences"),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  function updateModuleOverride(
    moduleId: RatingModuleId,
    field: "mode" | "simpleScale",
    value: string,
  ) {
    setPrefs((prev) => {
      if (!prev) return prev;
      const nextOverrides = { ...prev.moduleOverrides };
      const current = { ...(nextOverrides[moduleId] ?? {}) };
      if (!value) {
        delete current[field];
      } else if (field === "mode") {
        current.mode = value as UserRatingMode;
      } else {
        current.simpleScale = value as SimpleRatingScale;
      }
      if (!current.mode && !current.simpleScale && current.templateId == null) {
        delete nextOverrides[moduleId];
      } else {
        nextOverrides[moduleId] = current;
      }
      return { ...prev, moduleOverrides: nextOverrides };
    });
  }

  async function createTemplate() {
    if (!newName.trim() || newCriteria.length < 2) return;
    setSaving(true);
    setFeedback(null);
    try {
      const normalizedCriteria = newCriteria.map((c, idx) => ({
        ...c,
        key: slugKey(c.name, idx),
        displayOrder: idx,
      }));
      const res = await api<{ data: RatingTemplatePublic }>(
        "/rating-templates",
        {
          method: "POST",
          body: JSON.stringify({
            moduleId: newModuleId,
            name: newName.trim(),
            description: newDescription.trim() || null,
            criteria: normalizedCriteria,
          }),
        },
      );
      setCreatingTemplate(false);
      setNewName("");
      setNewDescription("");
      setNewCriteria(DEFAULT_NEW_CRITERIA);
      await load();
      setSelectedTemplateId(res.data.id);
      setFeedback({
        text: `Created custom template "${res.data.name}".`,
        isError: false,
      });
    } catch (err) {
      setFeedback({
        text: formatApiError(err, "Failed to create template"),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  async function deleteTemplate(templateId: string) {
    setSaving(true);
    setFeedback(null);
    try {
      await api(`/rating-templates/${templateId}`, { method: "DELETE" });
      await load();
      setFeedback({
        text: "Custom template deleted. Historical ratings using it remain preserved.",
        isError: false,
      });
    } catch (err) {
      setFeedback({
        text: formatApiError(err, "Failed to delete template"),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading || !prefs) {
    return (
      <SettingsPageShell wide>
        <SettingsPageHeader title="Ratings" />
        <LoadingState />
      </SettingsPageShell>
    );
  }

  const previewCanonical = selectedTemplate
    ? calculateWeightedCanonicalScore(selectedTemplate.criteria, previewScores)
    : 0;

  return (
    <SettingsPageShell wide>
      <SettingsPageHeader
        title="Ratings"
        description="Choose your personal rating mode, scale, per-module overrides, and optional CAWPILE-inspired multidimensional rating templates. Changing preferences never alters or rounds saved ratings."
      />

      {feedback && (
        <SettingsFeedbackBanner
          message={feedback.text}
          isError={feedback.isError}
        />
      )}

      <FormSection
        title="Global Rating System"
        description="Your default rating mode and scale across Feylore."
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(15rem, 1fr))",
            gap: "var(--space-4)",
          }}
        >
          <FormField label="Default Rating Mode" htmlFor="ratings-global-mode">
            <Select
              id="ratings-global-mode"
              value={prefs.mode}
              onChange={(e) =>
                setPrefs((prev) =>
                  prev
                    ? { ...prev, mode: e.target.value as UserRatingMode }
                    : prev,
                )
              }
            >
              <option value="disabled">
                Disabled (Favorites &amp; reviews only)
              </option>
              <option value="simple">Simple (Stars or 1–10)</option>
              <option value="advanced">
                Advanced (CAWPILE Breakdown &amp; Radar Chart)
              </option>
            </Select>
          </FormField>

          <FormField label="Simple Rating Scale" htmlFor="ratings-global-scale">
            <Select
              id="ratings-global-scale"
              value={prefs.simpleScale}
              onChange={(e) =>
                setPrefs((prev) =>
                  prev
                    ? {
                        ...prev,
                        simpleScale: e.target.value as SimpleRatingScale,
                      }
                    : prev,
                )
              }
            >
              <option value="5_star_half">
                5 Stars (Half-Star Increments)
              </option>
              <option value="5_star_whole">
                5 Stars (Whole-Star Increments)
              </option>
              <option value="10_point">
                Numerical (1–10, Half Increments)
              </option>
              <option value="10_point_whole">
                Numerical (1–10, Whole Increments)
              </option>
            </Select>
          </FormField>
        </div>

        <div className={styles.settingsActionsRow}>
          <Button
            type="button"
            variant="primary"
            disabled={saving}
            onClick={() => void savePreferences()}
          >
            {saving ? "Saving…" : "Save Rating Preferences"}
          </Button>
        </div>
      </FormSection>

      <FormSection
        title="Per-Module Overrides"
        description="Optionally use a different rating mode or scale for specific media libraries (for example, Advanced CAWPILE for Movies while keeping 5-Star Simple for Music)."
      >
        <div style={{ display: "grid", gap: "var(--space-3)" }}>
          {OVERRIDE_MODULES.map((mod) => {
            const ov = prefs.moduleOverrides[mod.id] ?? {};
            return (
              <div
                key={mod.id}
                style={{
                  display: "grid",
                  gridTemplateColumns:
                    "minmax(7rem, 10rem) repeat(2, minmax(10rem, 1fr))",
                  gap: "var(--space-3)",
                  alignItems: "center",
                  padding: "var(--space-2) var(--space-3)",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--color-border)",
                  background: "var(--color-surface)",
                }}
              >
                <span style={{ fontWeight: 600 }}>{mod.label}</span>
                <Select
                  aria-label={`${mod.label} rating mode`}
                  value={ov.mode ?? ""}
                  onChange={(e) =>
                    updateModuleOverride(mod.id, "mode", e.target.value)
                  }
                >
                  <option value="">Follow global ({prefs.mode})</option>
                  <option value="disabled">Disabled</option>
                  <option value="simple">Simple</option>
                  <option value="advanced">Advanced</option>
                </Select>
                <Select
                  aria-label={`${mod.label} simple scale`}
                  value={ov.simpleScale ?? ""}
                  onChange={(e) =>
                    updateModuleOverride(mod.id, "simpleScale", e.target.value)
                  }
                >
                  <option value="">Follow global scale</option>
                  <option value="5_star_half">5 Stars (Half)</option>
                  <option value="5_star_whole">5 Stars (Whole)</option>
                  <option value="10_point">1–10 (Half)</option>
                  <option value="10_point_whole">1–10 (Whole)</option>
                </Select>
              </div>
            );
          })}
        </div>

        <div className={styles.settingsActionsRow}>
          <Button
            type="button"
            variant="primary"
            disabled={saving}
            onClick={() => void savePreferences()}
          >
            {saving ? "Saving…" : "Save Module Overrides"}
          </Button>
        </div>
      </FormSection>

      <FormSection
        title="Advanced Rating Templates"
        description="Inspect built-in CAWPILE-inspired templates or build your own custom criteria and weights with a live radar preview. Editing a template creates a new revision so historical ratings are preserved."
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "var(--space-2)",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div
            style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}
          >
            {templates.map((tpl) => (
              <Button
                key={tpl.id}
                type="button"
                variant={tpl.id === selectedTemplateId ? "primary" : "default"}
                onClick={() => {
                  setCreatingTemplate(false);
                  setSelectedTemplateId(tpl.id);
                }}
              >
                {tpl.name} ({tpl.moduleId})
              </Button>
            ))}
          </div>
          <Button type="button" onClick={() => setCreatingTemplate((v) => !v)}>
            {creatingTemplate ? "Cancel New Template" : "+ New Custom Template"}
          </Button>
        </div>

        {creatingTemplate ? (
          <div
            style={{
              display: "grid",
              gap: "var(--space-4)",
              padding: "var(--space-4)",
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--color-border)",
              background: "var(--color-surface)",
            }}
          >
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))",
                gap: "var(--space-3)",
              }}
            >
              <FormField label="Template Name" htmlFor="tpl-new-name">
                <Input
                  id="tpl-new-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Sci-Fi & Worldbuilding"
                />
              </FormField>
              <FormField label="Module" htmlFor="tpl-new-module">
                <Select
                  id="tpl-new-module"
                  value={newModuleId}
                  onChange={(e) =>
                    setNewModuleId(e.target.value as RatingModuleId)
                  }
                >
                  {OVERRIDE_MODULES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>

            <FormField label="Description (optional)" htmlFor="tpl-new-desc">
              <Input
                id="tpl-new-desc"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="What makes this rubric useful for you?"
              />
            </FormField>

            <div style={{ display: "grid", gap: "var(--space-2)" }}>
              <strong>Criteria ({newCriteria.length})</strong>
              {newCriteria.map((crit, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(10rem, 1fr) 6rem auto",
                    gap: "var(--space-2)",
                    alignItems: "center",
                  }}
                >
                  <Input
                    aria-label={`Criterion ${idx + 1} name`}
                    value={crit.name}
                    onChange={(e) =>
                      setNewCriteria((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, name: e.target.value } : item,
                        ),
                      )
                    }
                  />
                  <Input
                    aria-label={`Criterion ${idx + 1} weight`}
                    type="number"
                    min={0.5}
                    max={5}
                    step={0.5}
                    value={String(crit.weight)}
                    onChange={(e) =>
                      setNewCriteria((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                weight: Math.max(
                                  0.5,
                                  Number(e.target.value) || 1,
                                ),
                              }
                            : item,
                        ),
                      )
                    }
                  />
                  <Button
                    type="button"
                    disabled={newCriteria.length <= 2}
                    onClick={() =>
                      setNewCriteria((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  disabled={newCriteria.length >= 12}
                  onClick={() =>
                    setNewCriteria((prev) => [
                      ...prev,
                      {
                        key: `criterion_${prev.length + 1}`,
                        name: `Criterion ${prev.length + 1}`,
                        weight: 1,
                        minScore: 1,
                        maxScore: 10,
                        displayOrder: prev.length,
                      },
                    ])
                  }
                >
                  + Add Criterion
                </Button>
              </div>
            </div>

            <div className={styles.settingsActionsRow}>
              <Button
                type="button"
                variant="primary"
                disabled={saving || !newName.trim()}
                onClick={() => void createTemplate()}
              >
                Create Template
              </Button>
            </div>
          </div>
        ) : selectedTemplate ? (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(18rem, 1fr))",
              gap: "var(--space-5)",
              padding: "var(--space-4)",
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--color-border)",
              background: "var(--color-surface)",
              alignItems: "center",
            }}
          >
            <div style={{ display: "grid", gap: "var(--space-3)" }}>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: "var(--space-2)",
                }}
              >
                <strong style={{ fontSize: "1rem" }}>
                  {selectedTemplate.name}
                </strong>
                <Badge role="info">
                  {selectedTemplate.isBuiltIn ? "Built-in" : "Custom"}
                </Badge>
                <Badge role="neutral">v{selectedTemplate.versionNumber}</Badge>
              </div>
              {selectedTemplate.description && (
                <p
                  style={{
                    margin: 0,
                    fontSize: "0.875rem",
                    color: "var(--color-text-muted)",
                  }}
                >
                  {selectedTemplate.description}
                </p>
              )}
              <div style={{ display: "grid", gap: "var(--space-2)" }}>
                {selectedTemplate.criteria.map((c) => (
                  <Slider
                    key={c.key}
                    label={`${c.name} (w: ${c.weight}×)`}
                    minValue={c.minScore}
                    maxValue={c.maxScore}
                    step={0.5}
                    value={previewScores[c.key] ?? 7}
                    onChange={(val) =>
                      setPreviewScores((prev) => ({
                        ...prev,
                        [c.key]: val,
                      }))
                    }
                  />
                ))}
              </div>
              {!selectedTemplate.isBuiltIn && (
                <div>
                  <Button
                    type="button"
                    disabled={saving}
                    onClick={() => void deleteTemplate(selectedTemplate.id)}
                  >
                    Delete Custom Template
                  </Button>
                </div>
              )}
            </div>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "var(--space-2)",
              }}
            >
              <RatingRadarChart
                criteria={selectedTemplate.criteria}
                scores={previewScores}
                size={240}
              />
              <span style={{ fontSize: "0.875rem", fontWeight: 600 }}>
                Interactive Preview:{" "}
                {previewCanonical != null
                  ? `${canonicalToStars(previewCanonical)}/5 (${previewCanonical}/100)`
                  : "—"}
              </span>
            </div>
          </div>
        ) : null}
      </FormSection>
    </SettingsPageShell>
  );
}
