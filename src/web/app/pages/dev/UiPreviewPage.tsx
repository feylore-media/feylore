import {
  Button,
  Input,
  Select,
  TextField,
} from "../../../components/primitives";
import { themeRegistry } from "../../../theme/registry";
import { useThemeContext } from "../../../theme/ThemeProvider";
import { MediaProgress } from "../../../components/ui/MediaProgress";
import bookStyles from "../../../components/books/books.module.css";
import { useState } from "react";
import {
  LibraryLayoutControl,
  LibraryFilters,
  LibraryToolbar,
} from "../../../components/ui/LibraryToolbar";

/** Development-only surface for inspecting real shared controls. */
export function UiPreviewPage() {
  const theme = useThemeContext();
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filter, setFilter] = useState("");
  return (
    <main style={{ display: "grid", gap: "var(--space-6)", maxWidth: "50rem" }}>
      <header>
        <h1>Interface preview</h1>
        <p>Shared components and theme roles</p>
      </header>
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
      {theme.diagnostics.length > 0 && (
        <p role="alert">{theme.diagnostics.join("; ")}</p>
      )}
      <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
        {[
          "paper",
          "surface",
          "surface-muted",
          "surface-raised",
          "accent",
          "text",
        ].map((role) => (
          <div
            key={role}
            style={{
              background: `var(--color-${role})`,
              border: "1px solid var(--color-border)",
              width: "6rem",
              height: "4rem",
            }}
            title={role}
          />
        ))}
      </div>
      <section>
        <h2>Typography</h2>
        <p>Library titles and supporting information.</p>
        <MediaProgress
          fraction={0.42}
          label="Reading progress"
          className={bookStyles.progressBar}
          fillClassName={bookStyles.progressFill}
        />
      </section>
      <section>
        <h2>Controls</h2>
        <div style={{ display: "flex", gap: "var(--space-2)" }}>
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
    </main>
  );
}
