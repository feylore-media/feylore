import { ItemTags } from "../../ItemTags";
import { Outlet } from "react-router";
import { NavBackLink } from "../../../../components/icons/NavLinks";
import { useTranslation } from "react-i18next";
import { EmptyState, LoadingState } from "../../../../components/states";
import { Button, ButtonLink } from "../../../../components/primitives";
import { BookDetailHero } from "../../../../components/books/detail/BookDetailHero";
import { BookDetailProvider, useBookDetailContext } from "./BookDetailContext";
import { BookDetailNavigation } from "./BookDetailNavigation";
import styles from "../../../../components/work-detail/work-detail.module.css";

function BookDetailLayoutContent() {
  const { t } = useTranslation("books");
  const {
    book,
    loading,
    error,
    refreshError,
    rating,
    setRating,
    toggleFavorite,
    reload,
    refreshPhysicalCopies,
  } = useBookDetailContext();

  if (loading) return <LoadingState />;
  if (error || !book) {
    return (
      <div className={styles.detailWorkspace}>
        <EmptyState ns="books" titleKey="bookNotFound" />
        <ButtonLink to="/books/library">{t("backToLibrary")}</ButtonLink>
      </div>
    );
  }

  return (
    <div className={styles.detailWorkspace}>
      <NavBackLink to="/books/library">{t("backToLibrary")}</NavBackLink>

      {refreshError && (
        <div role="alert">
          <span>{refreshError}</span>
          <Button type="button" onClick={reload}>
            {t("retry")}
          </Button>
        </div>
      )}

      <BookDetailHero
        book={book}
        rating={rating}
        onRatingChange={setRating}
        onFavoriteToggle={() => void toggleFavorite()}
        onShelfChange={reload}
        onPhysicalChange={refreshPhysicalCopies}
      />

      <ItemTags type="book" id={book.id} title={book.title} />
      <BookDetailNavigation />

      <Outlet />
    </div>
  );
}

export function BookDetailLayout() {
  return (
    <BookDetailProvider>
      <BookDetailLayoutContent />
    </BookDetailProvider>
  );
}
