import {
  Button,
  Checkbox,
  Input,
  ProgressBar,
  Select,
  Switch,
  TextArea,
  TextField,
} from "../../../components/primitives";
import { EmptyState } from "../../../components/states";
import {
  ChartFrame,
  ComparisonDeltaCard,
  DayOfWeekBars,
  RadialClockChart,
  RecordHighlightStrip,
  SankeyFlowChart,
  ScatterTrendChart,
  StackedBarChart,
  TimelineStrip,
  TraitDnaCard,
  TrajectoryChart,
  VerticalHistogram,
  WorldChoroplethMap,
} from "../../../components/charts";
import { themeRegistry, THEME_CONTRACT_VERSION } from "../../../theme/registry";
import { useThemeContext } from "../../../theme/ThemeProvider";
import {
  validateUiContracts,
  UI_CONTRACTS,
} from "../../../design-system/contracts";
import { MOTION_CONTRACT_VERSION } from "../../../motion/registry";
import { HOME_LAYOUT_CONTRACT_VERSION } from "../../../widgets";
import { MediaProgress } from "../../../components/ui/MediaProgress";
import {
  Badge,
  ChoiceCardGroup,
  CollectionTree,
  ColorSwatchPicker,
  ComparisonView,
  ConfirmDialog,
  Counter,
  CoverStack,
  DataTable,
  DateField,
  DatePicker,
  Disclosure,
  FileTriggerButton,
  FilterChip,
  FormField,
  FormSection,
  Menu,
  MiniCalendar,
  TimeField,
  ToggleChip,
  Notice,
  NumberField,
  Pagination,
  Popover,
  PropertyEditor,
  RepeatableField,
  SegmentedControl,
  Slider,
  SplitView,
  StatusIndicator,
  StepList,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  Tooltip,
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
  WidgetEditToolbar,
  WidgetSurface,
  cloneDefaultHomeLayout,
  widgetRegistry,
} from "../../../widgets";
import { WidgetDragHandle, WidgetGrid } from "../../../widgets/WidgetGrid";
import type { FeyloreSurfaceLayout } from "../../../widgets";
import previewStyles from "./ui-preview.module.css";
import { AudioItemRow } from "../../../components/ui/AudioItemRow";
import { PeopleEntityCollection } from "../../../components/people/PeopleEntityCollection";
import type { PeopleEntityCard } from "@shared/people";
import { VisualReferenceStudio } from "./VisualReferenceStudio";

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

const CREATOR_SAMPLES: PeopleEntityCard[] = [
  {
    id: "creator-artist",
    slug: "mira-vale",
    name: "Mira Vale",
    entityType: "person",
    photoFileId: null,
    roleLabels: ["Artist"],
    creditCounts: { album: 4, track: 37 },
    nextWork: null,
  },
  {
    id: "creator-author",
    slug: "alex-reader",
    name: "Alex Reader",
    entityType: "person",
    photoFileId: null,
    roleLabels: ["Author"],
    creditCounts: { book: 12, audiobook: 5 },
    nextWork: null,
  },
  {
    id: "creator-narrator",
    slug: "taylor-narrator",
    name: "Taylor Narrator",
    entityType: "person",
    photoFileId: null,
    roleLabels: ["Narrator"],
    creditCounts: { audiobook: 8 },
    nextWork: null,
  },
];

/** Development-only surface for inspecting real shared controls. */
export function UiPreviewPage() {
  const theme = useThemeContext();
  const animation = useAnimationPolicy();
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [chipVisible, setChipVisible] = useState(true);
  const [editingWidgets, setEditingWidgets] = useState(false);
  const [widgetDirty, setWidgetDirty] = useState(false);
  const [previewLayout, setPreviewLayout] = useState<FeyloreSurfaceLayout>(
    () => {
      const layout = cloneDefaultHomeLayout();
      return { ...layout, items: layout.items.slice(0, 3) };
    },
  );
  const [repeatItems, setRepeatItems] = useState(["Author", "Narrator"]);
  const [switchOn, setSwitchOn] = useState(true);
  const [numberValue, setNumberValue] = useState(3);
  const [sliderValue, setSliderValue] = useState(110);
  const [selectedFile, setSelectedFile] = useState<string>("No file chosen");
  const [choiceMode, setChoiceMode] = useState<"paper" | "sepia" | "night">(
    "paper",
  );
  const [swatchColor, setSwatchColor] = useState("accent");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [previewDate, setPreviewDate] = useState("2026-12-11");
  const [treeSelection, setTreeSelection] = useState<Set<string>>(
    () => new Set(["books"]),
  );
  const [propertyValues, setPropertyValues] = useState({
    title: "Evening shelf",
    language: "en",
  });

  return (
    <main className={previewStyles.page}>
      <header>
        <h1>Feylore Design System</h1>
        <p>
          Development gallery for foundation, components, motion and widgets
        </p>
      </header>

      <nav className={previewStyles.toc} aria-label="Gallery sections">
        {[
          ["Visual Reference", "visual-reference"],
          ["Contracts", "contracts"],
          ["Foundation", "foundation"],
          ["Indicators", "indicators"],
          ["Controls", "controls"],
          ["Forms", "forms"],
          ["Overlays", "overlays"],
          ["Advanced", "advanced"],
          ["Motion", "motion"],
          ["Widgets", "widgets"],
        ].map(([label, id]) => (
          <a key={id} href={`#${id}`}>
            {label}
          </a>
        ))}
      </nav>

      <VisualReferenceStudio />

      <section id="contracts" className={previewStyles.panel}>
        <h2>Contracts</h2>
        <p className={previewStyles.meta}>
          Theme v{UI_CONTRACTS.theme} · Motion v{UI_CONTRACTS.motion} · Widget
          layout v{UI_CONTRACTS.widgetLayout}
        </p>
        <ul>
          {validateUiContracts().contracts.map((contract) => (
            <li key={contract.id}>
              <strong>{contract.id}</strong> v{contract.version}:{" "}
              {contract.ok ? "ok" : contract.diagnostics.join("; ")}
            </li>
          ))}
        </ul>
        <p className={previewStyles.meta}>
          Module constants: theme {THEME_CONTRACT_VERSION}, motion{" "}
          {MOTION_CONTRACT_VERSION}, layout {HOME_LAYOUT_CONTRACT_VERSION}
        </p>
      </section>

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
          {animation.decorativeMotionEnabled ? "enabled" : "disabled"} ·
          Ambient: {animation.ambientEffectsEnabled ? "enabled" : "disabled"}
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
            <StatusIndicator
              key={role}
              label={role}
              role={role}
              variant="soft"
            />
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
          <Button variant="primary">Primary</Button>
          <Button variant="tonal">Tonal</Button>
          <Button>Default</Button>
          <Button variant="subtle">Subtle</Button>
          <Button variant="dangerSubtle">De-emphasized Delete</Button>
          <Button disabled>Disabled</Button>
          <Checkbox defaultSelected>Include unfinished</Checkbox>
          <Switch isSelected={switchOn} onChange={setSwitchOn}>
            Ambient motion
          </Switch>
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

      <section id="creators" className={previewStyles.panel}>
        <h2>Creator collections</h2>
        <p className={previewStyles.meta}>
          Shared artist, author and narrator cards with paged credit metadata,
          artwork fallback and compact list mode.
        </p>
        <PeopleEntityCollection items={CREATOR_SAMPLES} layout={layout} />
      </section>

      <section id="audio" className={previewStyles.panel}>
        <h2>Audio rows</h2>
        <p className={previewStyles.meta}>
          Shared track and episode structure with domain-owned playback and
          queue behavior.
        </p>
        <ul style={{ margin: 0, padding: 0 }}>
          <AudioItemRow
            marker="01"
            title="A Quiet Constellation"
            subtitle="Mira Vale · Evening Signals"
            duration="4:32"
            playbackState={{ state: "playing", label: "Playing" }}
            actions={
              <Button aria-label="Play A Quiet Constellation">Play</Button>
            }
          />
          <AudioItemRow
            title="The Long Way Home"
            subtitle="Northbound Radio · Published 12 Dec 2026"
            duration="38:14"
            progress={0.42}
            actions={
              <Button aria-label="Queue The Long Way Home">Queue</Button>
            }
          />
        </ul>
      </section>

      <section id="forms" className={previewStyles.panel}>
        <h2>Forms</h2>
        <FormSection
          title="Configuration"
          description="Shared form section, fields and repeatable entries."
          collapsible
        >
          <FormField label="Collection name" htmlFor="preview-collection">
            <Input id="preview-collection" defaultValue="Evening shelf" />
          </FormField>
          <FormField label="Notes" htmlFor="preview-notes">
            <TextArea
              id="preview-notes"
              defaultValue="Short editorial note for the collection."
              rows={3}
            />
          </FormField>
          <FormField label="View mode">
            <SegmentedControl
              name="preview-view-mode"
              aria-label="View mode"
              value={layout}
              onChange={(val) => setLayout(val as "grid" | "list")}
              options={[
                { value: "grid", label: "Grid" },
                { value: "list", label: "List" },
              ]}
            />
          </FormField>
          <Slider
            label="Font scale"
            value={sliderValue}
            onChange={setSliderValue}
            minValue={80}
            maxValue={200}
            step={5}
            formatValue={(v) => `${v}%`}
          />
          <FormField label="Upload progress">
            <ProgressBar value={68} label="Upload progress" />
          </FormField>
          <FormField label="Attachment">
            <FileTriggerButton
              label="Choose file"
              acceptedFileTypes={[".csv", ".txt"]}
              selectedText={selectedFile}
              onSelect={(files) =>
                setSelectedFile(files?.[0]?.name ?? "No file chosen")
              }
            />
          </FormField>
          <EmptyState
            compact
            title="No entries yet"
            detail="Compact empty state for inline sections and panels."
          />
          <ChoiceCardGroup
            label="Reader page theme"
            value={choiceMode}
            onChange={setChoiceMode}
            columns={3}
            options={[
              { value: "paper", label: "Paper", description: "Crisp light" },
              { value: "sepia", label: "Sepia", description: "Warm tint" },
              { value: "night", label: "Night", description: "Low glare" },
            ]}
          />
          <ColorSwatchPicker
            label="Accent color"
            value={swatchColor}
            onChange={setSwatchColor}
            swatches={[
              { key: "accent", label: "Accent", color: "var(--color-accent)" },
              { key: "rose", label: "Rose", color: "var(--color-accent-rose)" },
              {
                key: "mauve",
                label: "Mauve",
                color: "var(--color-accent-muted)",
              },
            ]}
            contrastTargets={[
              {
                label: "Dark surface",
                backgroundHex: "#141318",
                minRatio: 4.5,
              },
              {
                label: "Light surface",
                backgroundHex: "#f4f2f6",
                minRatio: 4.5,
              },
            ]}
          />
          <Tabs defaultSelectedKey="identity">
            <TabList aria-label="Preview sections">
              <Tab id="identity">Identity</Tab>
              <Tab id="appearance">Appearance</Tab>
              <Tab id="content">Featured content</Tab>
            </TabList>
            <TabPanel id="identity">
              <Notice tone="info" title="Shared notice">
                Inline semantic notice for permissions, restrictions, and
                guidance.
              </Notice>
            </TabPanel>
            <TabPanel id="appearance">
              <Notice tone="warning" title="Contrast check">
                Normal text requires 4.5:1 WCAG contrast; large text and UI
                controls require 3:1.
              </Notice>
            </TabPanel>
            <TabPanel id="content">
              <Button type="button" onClick={() => setConfirmOpen(true)}>
                Open confirm dialog
              </Button>
              <ConfirmDialog
                open={confirmOpen}
                onOpenChange={setConfirmOpen}
                title="Remove item?"
                description="This demonstrates the shared accessible confirmation dialog."
                confirmLabel="Remove"
                tone="danger"
                onConfirm={() => setConfirmOpen(false)}
              />
            </TabPanel>
          </Tabs>
          <NumberField
            label="Columns"
            value={numberValue}
            onChange={setNumberValue}
            minValue={1}
            maxValue={12}
          />
          <RepeatableField
            label="Credits"
            items={repeatItems}
            addLabel="Add credit"
            onAdd={() => setRepeatItems((items) => [...items, "Role"])}
            onRemove={(index) =>
              setRepeatItems((items) => items.filter((_, i) => i !== index))
            }
            onMove={(from, to) =>
              setRepeatItems((items) => {
                const next = [...items];
                const [moved] = next.splice(from, 1);
                next.splice(to, 0, moved);
                return next;
              })
            }
            renderItem={(item, index) => (
              <Input
                aria-label={`Credit ${index + 1}`}
                value={item}
                onChange={(event) =>
                  setRepeatItems((items) =>
                    items.map((entry, i) =>
                      i === index ? event.target.value : entry,
                    ),
                  )
                }
              />
            )}
          />
        </FormSection>
      </section>

      <section id="overlays" className={previewStyles.panel}>
        <h2>Overlays</h2>
        <div className={previewStyles.row}>
          <Tooltip content="Supplemental label only">
            <Button type="button">Tooltip target</Button>
          </Tooltip>
          <Popover label="Popover">
            <p className={previewStyles.meta}>Anchored secondary content.</p>
          </Popover>
          <Menu
            label="Actions"
            items={[
              { id: "edit", label: "Edit" },
              { id: "duplicate", label: "Duplicate" },
              { id: "delete", label: "Delete", isDisabled: true },
            ]}
          />
        </div>
      </section>

      <section id="advanced" className={previewStyles.panel}>
        <h2>Advanced</h2>
        <p className={previewStyles.meta}>
          DataTable, comparison, steps, split, property editor, tree, disclosure
          and date field using production components.
        </p>
        <DataTable
          aria-label="Preview table"
          columns={[
            {
              id: "name",
              name: "Name",
              isRowHeader: true,
              render: (row) => row.name,
            },
            { id: "type", name: "Type", render: (row) => row.type },
            { id: "status", name: "Status", render: (row) => row.status },
          ]}
          rows={[
            { id: "1", name: "Custom note", type: "text", status: "Active" },
            { id: "2", name: "Edition year", type: "number", status: "Draft" },
          ]}
        />
        <ComparisonView
          leftTitle="Existing"
          rightTitle="Incoming"
          left={<p>The Name of the Wind</p>}
          right={<p>Name of the Wind, The</p>}
          differences={[
            {
              label: "Title",
              left: "The Name of the Wind",
              right: "Name of the Wind, The",
            },
          ]}
        />
        <StepList
          currentId="identify"
          steps={[
            { id: "discover", label: "Discover" },
            { id: "extract", label: "Extract" },
            { id: "identify", label: "Identify" },
            { id: "publish", label: "Publish" },
          ]}
        />
        <SplitView
          primary={
            <CollectionTree
              aria-label="Library hierarchy"
              items={[
                {
                  id: "books",
                  label: "Books",
                  children: [
                    { id: "fiction", label: "Fiction" },
                    { id: "history", label: "History" },
                  ],
                },
                { id: "music", label: "Music" },
              ]}
              selectedKeys={treeSelection}
              onSelectionChange={setTreeSelection}
            />
          }
          secondary={
            <PropertyEditor
              items={[
                {
                  id: "title",
                  label: "Title",
                  value: propertyValues.title,
                },
                {
                  id: "language",
                  label: "Language",
                  value: propertyValues.language,
                },
              ]}
              onChange={(id, value) =>
                setPropertyValues((current) => ({ ...current, [id]: value }))
              }
            />
          }
        />
        <Disclosure title="Advanced options">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "1rem",
              alignItems: "flex-start",
            }}
          >
            <DateField
              label="Scheduled date"
              value={previewDate}
              onChange={(value) => setPreviewDate(value ?? "")}
            />
            <DatePicker
              label="Pick date"
              value={previewDate}
              onChange={(value) => setPreviewDate(value ?? "")}
            />
            <TimeField
              label="Start time"
              value="19:30"
              onChange={() => undefined}
            />
            <ToggleChip isSelected={true} onChange={() => undefined} count={4}>
              Toggle chip
            </ToggleChip>
            <MiniCalendar
              value={previewDate}
              onChange={(value) => setPreviewDate(value)}
              ariaLabel="Preview calendar"
            />
          </div>
        </Disclosure>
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
            <MotionSurface
              key={effect}
              effect={effect}
              className={previewStyles.motionCard}
              role="button"
              tabIndex={0}
              aria-label={`${label} motion sample`}
            >
              <strong>{label}</strong>
              <span>mediaCard / control sample</span>
            </MotionSurface>
          ))}
          <MotionSurface
            effect="reveal"
            className={previewStyles.motionCard}
            role="button"
            tabIndex={0}
            aria-label="Reveal motion sample"
          >
            <strong>Reveal</strong>
            <span>{motionPresets["dialog.enter"].durationMs}ms enter</span>
          </MotionSurface>
        </div>
      </section>

      <section id="pagination-coverstack" className={previewStyles.panel}>
        <h2>Pagination &amp; CoverStack</h2>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
          }}
        >
          <CoverStack
            coverFileIds={[]}
            title="The Lantern Chronicles"
            size="md"
          />
          <Pagination
            page={2}
            totalPages={8}
            totalItems={384}
            pageSize={48}
            onPageChange={() => {}}
          />
        </div>
      </section>

      <section id="widgets" className={previewStyles.panel}>
        <h2>Widgets</h2>
        <WidgetSurface
          editing={editingWidgets}
          toolbar={
            <WidgetEditToolbar
              editing={editingWidgets}
              dirty={widgetDirty}
              onEdit={() => {
                setEditingWidgets(true);
                setWidgetDirty(false);
              }}
              onCancel={() => {
                setEditingWidgets(false);
                setWidgetDirty(false);
              }}
              onSave={() => {
                setEditingWidgets(false);
                setWidgetDirty(false);
              }}
              onReset={() => {
                const layout = cloneDefaultHomeLayout();
                setPreviewLayout({
                  ...layout,
                  items: layout.items.slice(0, 3),
                });
                setWidgetDirty(true);
              }}
              onAdd={() => setWidgetDirty(true)}
            />
          }
        >
          <p className={previewStyles.meta}>
            Real React Grid Layout surface · {widgetRegistry.length} registered
            definitions
          </p>
          <WidgetGrid
            items={previewLayout}
            editing={editingWidgets}
            onLayoutChange={(layout) => {
              setPreviewLayout(layout);
              setWidgetDirty(true);
            }}
            rowHeight={40}
          >
            {previewLayout.items.map((item) => {
              const definition = widgetRegistry.find(
                (entry) => entry.id === item.definitionId,
              );
              return (
                <div key={item.id} className={previewStyles.widgetGridItem}>
                  <WidgetDragHandle visible={editingWidgets} />
                  <WidgetContainer
                    title={definition?.name ?? item.definitionId}
                    editing={editingWidgets}
                  >
                    <p className={previewStyles.meta}>
                      {item.definitionId} · {item.w}×{item.h}
                    </p>
                  </WidgetContainer>
                </div>
              );
            })}
          </WidgetGrid>
        </WidgetSurface>
      </section>

      <section
        className={previewStyles.section}
        aria-labelledby="stats-charts-preview"
      >
        <h2 id="stats-charts-preview">Stats Visualization Primitives</h2>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
            gap: "var(--space-4)",
          }}
        >
          <ChartFrame title="Vertical Histogram">
            <VerticalHistogram
              bins={[
                { key: "1", label: "1★", value: 2 },
                { key: "2", label: "2★", value: 4 },
                { key: "3", label: "3★", value: 9 },
                { key: "4", label: "4★", value: 18 },
                { key: "5", label: "5★", value: 14 },
              ]}
            />
          </ChartFrame>
          <ChartFrame title="24-Hour Radial Clock">
            <RadialClockChart
              hours={[
                { hour: 8, value: 4 },
                { hour: 12, value: 6 },
                { hour: 21, value: 14 },
                { hour: 22, value: 11 },
              ]}
            />
          </ChartFrame>
          <ChartFrame title="Day of Week Cadence">
            <DayOfWeekBars
              days={[
                { dayIndex: 1, label: "Mon", value: 5 },
                { dayIndex: 2, label: "Tue", value: 7 },
                { dayIndex: 3, label: "Wed", value: 6 },
                { dayIndex: 4, label: "Thu", value: 8 },
                { dayIndex: 5, label: "Fri", value: 4 },
                { dayIndex: 6, label: "Sat", value: 12 },
                { dayIndex: 0, label: "Sun", value: 10 },
              ]}
            />
          </ChartFrame>
          <ChartFrame title="Stacked Composition">
            <StackedBarChart
              rows={[
                {
                  key: "2026-03",
                  label: "Mar 26",
                  segments: [
                    { key: "books", label: "Books", value: 4 },
                    { key: "movies", label: "Movies", value: 6 },
                  ],
                },
                {
                  key: "2026-04",
                  label: "Apr 26",
                  segments: [
                    { key: "books", label: "Books", value: 5 },
                    { key: "movies", label: "Movies", value: 3 },
                  ],
                },
              ]}
            />
          </ChartFrame>
          <ChartFrame title="Scatter & Trend Line">
            <ScatterTrendChart
              xLabel="Pages"
              yLabel="Rating"
              points={[
                { key: "a", label: "Short", x: 180, y: 3.5 },
                { key: "b", label: "Medium", x: 340, y: 4.5 },
                { key: "c", label: "Epic", x: 680, y: 4.8 },
              ]}
            />
          </ChartFrame>
          <ChartFrame title="Sankey Flow">
            <SankeyFlowChart
              nodes={[
                { id: "ebook", label: "Ebook", column: 0 },
                { id: "read", label: "Completed", column: 1 },
                { id: "high", label: "4–5★", column: 2 },
              ]}
              links={[
                { source: "ebook", target: "read", value: 12 },
                { source: "read", target: "high", value: 10 },
              ]}
            />
          </ChartFrame>
          <ChartFrame title="World Origins">
            <WorldChoroplethMap
              countries={[
                { name: "Japan", count: 9 },
                { name: "United Kingdom", count: 7 },
                { name: "Iceland", count: 4 },
              ]}
            />
          </ChartFrame>
          <ChartFrame title="Explainable DNA">
            <TraitDnaCard
              sampleSize={12}
              traits={[
                {
                  key: "pace",
                  label: "Long-form focus",
                  valueLabel: "68% ≥ 350p",
                  scorePct: 68,
                  formulaNote:
                    "Share of completed books with 350+ pages (n=12)",
                },
              ]}
            />
          </ChartFrame>
          <ChartFrame title="Trajectory">
            <TrajectoryChart
              points={[
                {
                  key: "1",
                  progressLabel: "15%",
                  sentimentScore: 0.5,
                  kind: "neutral",
                },
                {
                  key: "2",
                  progressLabel: "60%",
                  sentimentScore: -1.2,
                  kind: "low",
                  note: "Slow middle",
                },
                {
                  key: "3",
                  progressLabel: "92%",
                  sentimentScore: 1.8,
                  kind: "high",
                  note: "Great finale",
                },
              ]}
            />
          </ChartFrame>
          <ChartFrame title="Timeline & Records">
            <TimelineStrip
              entries={[
                {
                  key: "1",
                  dateLabel: "Apr 12",
                  title: "Discovered Ursula K. Le Guin",
                },
              ]}
            />
            <RecordHighlightStrip
              records={[
                { key: "r1", label: "Longest session", value: "3h 20m" },
              ]}
            />
            <ComparisonDeltaCard
              label="Active hours"
              currentValue="24h"
              previousValue="18h"
              baselineLabel="Previous month"
              deltaText="+33%"
              deltaPositive
            />
          </ChartFrame>
        </div>
      </section>
    </main>
  );
}
