import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/primitives";
import { EmptyState, LoadingState } from "../../components/states";
import { useLibraryLayoutPreference } from "../../hooks/useLibraryViewDefaults";
import { useShelves } from "../../hooks/shelves/useShelves";
import { ShelvesList } from "../../components/shelves/ShelvesList";
import {
  LibraryLayoutControl,
  LibraryToolbar,
} from "../../components/ui/LibraryToolbar";
import styles from "./pages.module.css";

export function ShelvesPage() {
  const { t } = useTranslation(["shelves", "empty"]);
  const { shelves, loading, error, reload } = useShelves();
  const [layout, setLayout] = useLibraryLayoutPreference("grid");

  if (loading) return <LoadingState />;
  if (error) {
    return (
      <p role="alert">
        {t("shelves:loadError")}{" "}
        <Button type="button" onClick={() => void reload()}>
          {t("shelves:retry")}
        </Button>
      </p>
    );
  }

  if (shelves.length === 0) {
    return (
      <div className={styles.page}>
        <EmptyState titleKey="noShelves" detailKey="noShelvesDetail" />
        <Link to="/shelves/new">
          <Button variant="primary">{t("shelves:create")}</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <h1>{t("shelves:title")}</h1>
      <LibraryToolbar>
        <Link to="/shelves/new">
          <Button>{t("shelves:create")}</Button>
        </Link>
        <LibraryLayoutControl
          value={layout}
          onChange={setLayout}
          gridLabel={t("shelves:gridView")}
          listLabel={t("shelves:listView")}
        />
      </LibraryToolbar>
      <ShelvesList shelves={shelves} layout={layout} />
    </div>
  );
}
