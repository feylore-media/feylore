import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/primitives";
import { EmptyState, LoadingState } from "../../components/states";
import { useLibraryLayoutPreference } from "../../hooks/useLibraryViewDefaults";
import { ShelvesList } from "../../components/shelves/ShelvesList";
import {
  LibraryLayoutControl,
  LibraryToolbar,
} from "../../components/ui/LibraryToolbar";
import { useShelves } from "../../hooks/shelves/useShelves";
import pageStyles from "./pages.module.css";
import { ShelfDetailPage } from "./ShelfDetailPage";

export function UniversesPage() {
  const { t } = useTranslation("shelves");
  const { shelves, loading, error } = useShelves(undefined, "universe");
  const [layout, setLayout] = useLibraryLayoutPreference("grid");

  if (loading) return <LoadingState />;
  if (error) {
    return <p role="alert">{t("universesLoadError")}</p>;
  }

  if (shelves.length === 0) {
    return (
      <div className={pageStyles.page}>
        <EmptyState
          titleKey="noUniverses"
          detailKey="noUniversesDetail"
          ns="shelves"
        />
        <Link to="/shelves/new?kind=universe">
          <Button variant="primary">{t("createUniverse")}</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className={pageStyles.page}>
      <h1>{t("universesTitle")}</h1>
      <p className={pageStyles.lead}>{t("universesLead")}</p>
      <LibraryToolbar>
        <Link to="/shelves/new?kind=universe">
          <Button>{t("createUniverse")}</Button>
        </Link>
        <LibraryLayoutControl
          value={layout}
          onChange={setLayout}
          gridLabel={t("gridView")}
          listLabel={t("listView")}
        />
      </LibraryToolbar>
      <ShelvesList shelves={shelves} layout={layout} />
    </div>
  );
}

export function UniverseDetailPage() {
  return <ShelfDetailPage universe />;
}
