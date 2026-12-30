import { useBookDetailContext } from "./BookDetailContext";
import { YourReadingSection } from "../../../../components/books/detail/overview/YourReadingSection";
import { YourActivitySection } from "../../../../components/books/detail/overview/YourActivitySection";
import { JournalTeaserSection } from "../../../../components/books/detail/overview/JournalTeaserSection";
import { FormatsSummarySection } from "../../../../components/books/detail/overview/FormatsSummarySection";
import {
  OverviewAboutSection,
  OverviewGenresSection,
  OverviewShelvesSection,
} from "../../../../components/books/detail/overview/OverviewSections";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../../auth-context";
import { RelatedMediaSection } from "../../../../components/work-detail/RelatedMediaSection";
import { SeriesStrip } from "../../../../components/work-detail/SeriesStrip";
import { MyRatingSection } from "../../../../components/books/detail/overview/MyRatingSection";
import { PhysicalCopiesSection } from "../../../../components/books/detail/PhysicalCopiesSection";

export function BookOverviewPage() {
  const { book, shelves, slug, reload, physicalCopiesVersion } =
    useBookDetailContext();
  const canManage = usePermission(PERMISSIONS.BOOKS_WRITE);
  if (!book) return null;

  return (
    <>
      <YourReadingSection book={book} />
      <MyRatingSection slug={slug} />
      <OverviewAboutSection description={book.description} />
      {book.series && book.seriesBooks.length > 0 && (
        <SeriesStrip
          seriesId={book.series.id}
          seriesName={book.series.name}
          members={book.seriesBooks}
        />
      )}
      <OverviewShelvesSection
        bookId={book.id}
        shelves={shelves}
        onShelfChange={reload}
      />
      <OverviewGenresSection genres={book.genres} />
      <FormatsSummarySection book={book} />
      <PhysicalCopiesSection
        slug={slug}
        manifestations={book.manifestations}
        refreshVersion={physicalCopiesVersion}
      />
      <RelatedMediaSection
        entityType="book"
        entityId={book.id}
        entitySlug={slug}
        canManage={canManage}
        onChanged={reload}
      />
      <JournalTeaserSection slug={slug} summary={book.journalSummary} />
      <YourActivitySection slug={slug} />
    </>
  );
}
