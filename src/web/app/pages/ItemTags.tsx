import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useAccountApi } from "../useAccountApi";
import { Button } from "../../components/primitives";
import styles from "./pages.module.css";

type TagRow = {
  type: string;
  id: string;
  title: string;
  personalTags?: string[];
  catalogTags?: string[];
};
interface Suggestion {
  name: string;
  count: number;
}
function useTags(filter: string | null, revision = 0) {
  const api = useAccountApi();
  const [options, setOptions] = useState<Suggestion[]>([]);
  useEffect(() => {
    if (filter === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api<{ data: Suggestion[] }>(
        "/search/tags?q=" + encodeURIComponent(filter.slice(0, 64)),
        { signal: controller.signal },
      )
        .then(({ data }) => {
          if (!controller.signal.aborted) setOptions(data);
        })
        .catch(() => {
          if (!controller.signal.aborted) setOptions([]);
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filter, revision, api]);
  return options;
}

export function TagBrowser({
  query,
  choose,
  revision,
}: {
  query: string;
  choose: (value: string) => void;
  revision: number;
}) {
  const { t } = useTranslation("search");
  const [filter, setFilter] = useState("");
  const selected = /^(#|tag:)/i.test(query)
    ? query
        .replace(/^(#|tag:)/i, "")
        .split(",")
        .map((v) => v.trim().replace(/^#/, ""))
        .filter(Boolean)
    : [];
  const options = useTags(filter, revision);
  const active = selected.map((name) => name.toLowerCase());
  const change = (values: string[]) =>
    choose(values.length ? "#" + values.join(", #") : "");
  return (
    <details
      className={styles.tagBrowser}
      open={query === "" || selected.length > 0}
    >
      <summary>{t("browseTags")}</summary>
      <p className={styles.searchSnippet}>{t("matchAll")}</p>
      <input
        type="search"
        aria-label={t("filterTags")}
        placeholder={t("filterTags")}
        className={styles.searchInputWide}
        maxLength={64}
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <div className={styles.resultTags}>
        {selected.map((name, i) => (
          <Button
            key={i}
            aria-pressed={true}
            variant="primary"
            onPress={() => change(selected.filter((_, n) => n !== i))}
          >
            #{name} ×
          </Button>
        ))}
        {options
          .filter((tag) => !active.includes(tag.name.toLowerCase()))
          .map((tag) => (
            <Button
              key={tag.name}
              disabled={selected.length >= 8}
              aria-pressed={false}
              onPress={() => {
                change([...selected, tag.name]);
                setFilter("");
              }}
            >
              #{tag.name} ({tag.count})
            </Button>
          ))}
      </div>
    </details>
  );
}

export function ItemTags({ type, id, title }: TagRow) {
  const api = useAccountApi();
  const [item, setItem] = useState<TagRow | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api<{ data: Pick<TagRow, "personalTags" | "catalogTags"> | null }>(
      "/search/tags?" + new URLSearchParams({ type, id }),
      { signal: controller.signal },
    )
      .then(({ data }) => {
        if (!controller.signal.aborted)
          setItem(data ? { type, id, title, ...data } : null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setItem(null);
      });
    return () => controller.abort();
  }, [type, id, title, api]);
  if (!item || item.id !== id || item.type !== type) return null;
  return (
    <ResultTags
      key={type + id}
      row={item}
      onSave={(personalTags) => setItem({ ...item, personalTags })}
    />
  );
}

export function ResultTags({
  row,
  onSave,
}: {
  row: TagRow;
  onSave: (tags: string[]) => void;
}) {
  const { t } = useTranslation("search");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const api = useAccountApi();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const last = draft.split(",").at(-1)?.trim() ?? "";
  const suggestions = useTags(editing ? last : null);
  const entered = draft.split(",").map((value) => value.trim().toLowerCase());
  if (!row.personalTags) return null;
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(false);
    try {
      const tags = draft
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean);
      const result = await api<{ data: { tags: string[] } }>("/search/tags", {
        method: "PUT",
        body: JSON.stringify({ type: row.type, id: row.id, tags }),
      });
      onSave(result.data.tags);
      setEditing(false);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <div className={styles.resultTags}>
        {[...new Set([...(row.catalogTags ?? []), ...row.personalTags])].map(
          (tag) => (
            <Link
              key={tag}
              className={styles.resultTag}
              to={{
                pathname: "/search",
                search: new URLSearchParams({ q: "#" + tag }).toString(),
              }}
            >
              #{tag}
            </Link>
          ),
        )}
        {!editing && (
          <Button
            type="button"
            aria-label={t("editFor", { title: row.title })}
            onPress={() => {
              setDraft(row.personalTags?.join(", ") ?? "");
              setError(false);
              setEditing(true);
            }}
          >
            {row.personalTags.length ? t("editTags") : t("addTags")}
          </Button>
        )}
      </div>
      {editing && (
        <form className={styles.tagEditor} onSubmit={save}>
          <label>
            {t("privateTags")}
            <input
              className={styles.searchInputWide}
              value={draft}
              disabled={saving}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t("example")}
            />
          </label>
          <div className={styles.resultTags}>
            {suggestions
              .filter((tag) => !entered.includes(tag.name.toLowerCase()))
              .slice(0, 5)
              .map((tag) => (
                <Button
                  key={tag.name}
                  type="button"
                  disabled={saving}
                  onPress={() =>
                    setDraft(
                      draft.slice(0, draft.lastIndexOf(",") + 1) +
                        (draft.includes(",") ? " " : "") +
                        tag.name +
                        ", ",
                    )
                  }
                >
                  {tag.name}
                </Button>
              ))}
          </div>
          <p className={styles.searchSnippet}>{t("tagHelp")}</p>
          {error && <p role="alert">{t("saveError")}</p>}
          <div className={styles.resultTags}>
            <Button type="submit" variant="primary" disabled={saving}>
              {t("save")}
            </Button>
            <Button
              type="button"
              disabled={saving}
              onPress={() => setEditing(false)}
            >
              {t("cancel")}
            </Button>
          </div>
        </form>
      )}
    </>
  );
}

export function ManageTags({
  items,
  revision,
  done,
  clear,
}: {
  items: { id: string; type: string }[];
  revision: number;
  done: () => void;
  clear: () => void;
}) {
  const { t } = useTranslation("search");
  const api = useAccountApi();
  const [action, setAction] = useState("add");
  const [name, setName] = useState("");
  const [replacement, setReplacement] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState(false);
  const options = useTags(open ? name : null, revision);
  const bulk = action === "add" || action === "remove";
  async function apply(event: React.FormEvent) {
    event.preventDefault();
    if (pending || !name.trim() || (bulk && !items.length)) return;
    if (
      !bulk &&
      !window.confirm(
        t(action === "rename" ? "confirmRename" : "confirmDelete", {
          name,
          replacement,
        }),
      )
    )
      return;
    setPending(true);
    try {
      const { data } = await api<{ data: { changed: number } }>(
        "/search/tags",
        {
          method: "PATCH",
          body: JSON.stringify({
            action,
            name,
            ...(bulk ? { items } : action === "rename" ? { replacement } : {}),
          }),
        },
      );
      setMessage(t("changed", { total: data.changed }));
      setName("");
      setReplacement("");
      done();
    } catch {
      setMessage(t("saveError"));
    } finally {
      setPending(false);
    }
  }
  return (
    <details
      className={styles.tagBrowser}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{t("manageTags")}</summary>
      <p>{t("privateOnly")}</p>
      <form onSubmit={apply} className={styles.tagEditor}>
        <label>
          {t("operation")}
          <select
            value={action}
            disabled={pending}
            onChange={(e) => {
              setAction(e.target.value);
              setMessage("");
            }}
          >
            {["add", "remove", "rename", "delete"].map((key) => (
              <option key={key} value={key}>
                {t("actions." + key)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("name")}
          <input
            required
            maxLength={64}
            pattern="[^,]+"
            disabled={pending}
            className={styles.searchInputWide}
            value={name}
            list="tag-choices"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <datalist id="tag-choices">
          {options.map((tag) => (
            <option key={tag.name} value={tag.name} />
          ))}
        </datalist>
        {action === "rename" && (
          <label>
            {t("newName")}
            <input
              disabled={pending}
              required
              maxLength={64}
              pattern="[^,]+"
              className={styles.searchInputWide}
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
            />
          </label>
        )}
        {bulk && <p>{t("selection", { total: items.length })}</p>}
        <div className={styles.resultTags}>
          <Button
            type="submit"
            disabled={
              pending ||
              !name.trim() ||
              (bulk && !items.length) ||
              (action === "rename" && !replacement.trim())
            }
          >
            {t("apply")}
          </Button>
          {bulk && (
            <Button
              type="button"
              disabled={pending || !items.length}
              onPress={clear}
            >
              {t("clearSelection")}
            </Button>
          )}
        </div>
        <p role="status">{message}</p>
      </form>
    </details>
  );
}
