import {
  Button,
  Input,
  Select,
  TextField,
} from "../../../components/primitives";
import { themeRegistry } from "../../../theme/registry";
import { useThemeContext } from "../../../theme/ThemeProvider";
import { MediaProgress } from "../../../components/ui/MediaProgress";
import {
  Badge,
  Counter,
  FilterChip,
  StatusIndicator,
  Tag,
} from "../../../components/ui";
import bookStyles from "../../../components/books/books.module.css";
import { useState } from "react";
import {
  LibraryLayoutControl,
  LibraryFilters,
  LibraryToolbar,
} from "../../../components/ui/LibraryToolbar";
import { MotionSurface } from "../../../motion/MotionSurface";
import { motionPresets, MOTION_EFFECTS } from "../../../motion/registry";
import { useAnimationPolicy } from "../../../animation/useAnimationPolicy";
import {
  WidgetContainer,
  WidgetSurface,
  widgetRegistry,
} from "../../../widgets";
import previewStyles from "./ui-preview.module.css";

const COLOR_ROLES = [
  "paper",
  "surface",
  "surface-muted",
  "surface-raised",
  "accent",
  "text",
  "text-muted",
  "border",
  "info",
  "success",
  "warning",
  "danger",
  "status-planned",
  "status-active",
  "status-paused",
  "status-completed",
  "status-abandoned",
] as const;

const STATUS_ROLES = [
  "planned",
  "active",
  "paused",
  "completed",
  "abandoned",
] as const;

/** Development-only surface for inspecting real shared controls. */
export function UiPreviewPage() {
  const theme = useThemeContext();
  const animation = useAnimationPolicy();
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [chipVisible, setChipVisible] = useState(true);
  const [editingWidgets, setEditingWidgets] = useState(false);

  return (
    <main className={previewStyles.page}>
      <header>
        <h1>Feylore Design System</h1>
        <p>Development gallery for foundation, components, motion and widgets</p>
      </header>

      <nav className={previewStyles.toc} aria-label="Gallery sections">
        {[
          "Foundation",
          "Indicators",
          "Controls",
          "Motion",
          "Widgets",
        ].map((section) => (
          <a key={section} href={`#${section.toLowerCase()}`}>
            {section}
          </a>
        ))}
      </nav>

      <section className={previewStyles.panel}>
        <h2>Theme</h2>
        <div className={previewStyles.row}>
          <label>
            Theme{" "}
            <select
              value={theme.themeId}
              onChange={(event) => theme.setThemeId(event.target.value)}
            >
              {themeRegistry.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Appearance{" "}
            <select
              value={theme.preference}
              onChange={(event) =>
                theme.setPreference(
                  event.target.value as "light" | "dark" | "system",
                )
              }
            >
              <option value="dark">Dark</option>
              <option value="light">Light</option>
              <option value="system">System</option>
            </select>
          </label>
        </div>
        {theme.diagnostics.length > 0 && (
          <p role="alert">{theme.diagnostics.join("; ")}</p>
        )}
        <p className={previewStyles.meta}>
          Decorative motion:{" "}
          {animation.decorativeMotionEnabled ? "enabled" : "disabled"} · Ambient:{" "}
          {animation.ambientEffectsEnabled ? "enabled" : "disabled"}
        </p>
      </section>

      <section id="foundation" className={previewStyles.panel}>
        <h2>Foundation</h2>
        <h3>Colors</h3>
        <div className={previewStyles.swatches}>
          {COLOR_ROLES.map((role) => (
            <div key={role} className={previewStyles.swatch}>
              <div
                className={previewStyles.swatchColor}
                style={{ background: `var(--color-${role})` }}
                title={`--color-${role}`}
              />
              <code>--color-{role}</code>
            </div>
          ))}
        </div>
        <h3>Typography</h3>
        <p style={{ fontFamily: "var(--font-display)", fontSize: "1.5rem" }}>
          Display — library character
        </p>
        <p>UI — supporting information and controls.</p>
        <MediaProgress
          fraction={0.42}
          label="Reading progress"
          className={bookStyles.progressBar}
          fillClassName={bookStyles.progressFill}
        />
      </section>

      <section id="indicators" className={previewStyles.panel}>
        <h2>Indicators</h2>
        <h3>Soft</h3>
        <div className={previewStyles.row}>
          {STATUS_ROLES.map((role) => (
            <StatusIndicator key={role} label={role} role={role} variant="soft" />
          ))}
          <Badge role="danger">Failed</Badge>
          <Badge role="success">Complete</Badge>
        </div>
        <h3>Solid / Outline / Dot</h3>
        <div className={previewStyles.row}>
          <StatusIndicator label="Reading" role="active" variant="solid" />
          <StatusIndicator label="Paused" role="paused" variant="outline" />
          <StatusIndicator label="Finished" role="completed" variant="dot" />
          <Tag>Fantasy</Tag>
          <Tag role="accent" variant="soft">
            Series
          </Tag>
          {chipVisible ? (
            <FilterChip onRemove={() => setChipVisible(false)}>
              Author filter
            </FilterChip>
          ) : (
            <Button type="button" onClick={() => setChipVisible(true)}>
              Restore chip
            </Button>
          )}
          <Counter value={128} role="accent" aria-label="128 items" />
        </div>
      </section>

      <section id="controls" className={previewStyles.panel}>
        <h2>Controls</h2>
        <div className={previewStyles.row}>
          <Button>Default</Button>
          <Button variant="primary">Primary</Button>
          <Button disabled>Disabled</Button>
        </div>
        <TextField id="preview-field" label="Label" placeholder="Type here" />
        <label>
          Browse search <Input placeholder="Search books" />
        </label>{" "}
        <label>
          Sort{" "}
          <Select defaultValue="title">
            <option value="title">Title</option>
            <option value="added">Recently added</option>
          </Select>
        </label>
        <LibraryToolbar>
          <LibraryLayoutControl
            value={layout}
            onChange={setLayout}
            gridLabel="Grid"
            listLabel="List"
          />
          <LibraryFilters
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            label="Filters"
            description="Changes apply immediately."
            clearLabel="Clear"
            doneLabel="Done"
            activeCount={filter ? 1 : 0}
            onClear={() => setFilter("")}
          >
            <Input
              aria-label="Example filter"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </LibraryFilters>
        </LibraryToolbar>
      </section>

      <section id="motion" className={previewStyles.panel}>
        <h2>Motion</h2>
        <p className={previewStyles.meta}>
          Registered effects: {MOTION_EFFECTS.join(", ")}. Hover or press the
          samples. Policy respects instance, user and OS reduced motion.
        </p>
        <div className={previewStyles.motionGrid}>
          {(
            [
              ["lift", "Lift"],
              ["pop", "Pop"],
              ["press", "Press"],
              ["glow", "Glow"],
            ] as const
          ).map(([effect, label]) => (
            <MotionSurface key={effect} effect={effect} className={previewStyles.motionCard}>
              <strong>{label}</strong>
              <span>mediaCard / control sample</span>
            </MotionSurface>
          ))}
          <MotionSurface effect="reveal" className={previewStyles.motionCard}>
            <strong>Reveal</strong>
            <span>{motionPresets["dialog.enter"].durationMs}ms enter</span>
          </MotionSurface>
        </div>
      </section>

      <section id="widgets" className={previewStyles.panel}>
        <h2>Widgets</h2>
        <WidgetSurface
          editing={editingWidgets}
          toolbar={
            <>
              <Button
                type="button"
                variant={editingWidgets ? "primary" : "default"}
                onClick={() => setEditingWidgets((value) => !value)}
              >
                {editingWidgets ? "Done editing" : "Edit layout"}
              </Button>
              <span className={previewStyles.meta}>
                {widgetRegistry.length} registered definitions · RGL mounts in
                Wave 4
              </span>
            </>
          }
        >
          <div className={previewStyles.widgetGrid}>
            {widgetRegistry.map((widget) => (
              <WidgetContainer
                key={widget.id}
                title={widget.name}
                editing={editingWidgets}
              >
                <p className={previewStyles.meta}>
                  {widget.id} · {widget.defaultSize.w}×{widget.defaultSize.h} ·{" "}
                  {widget.supportedSurfaces.join(", ")}
                </p>
              </WidgetContainer>
            ))}
          </div>
        </WidgetSurface>
      </section>
    </main>
  );
}
