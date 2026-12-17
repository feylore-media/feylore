import { useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  bookPath,
  bookEditionsPath,
  bookMetadataPath,
  bookJournalPath,
  bookDnaPath,
  bookHistoryPath,
  bookReviewPath,
} from "../../../../routes/paths";
import { WorkDetailTabNav } from "../../../../components/work-detail/WorkDetailTabNav";

export function BookDetailNavigation() {
  const { t } = useTranslation("books");
  const { slug } = useParams<{ slug: string }>();
  if (!slug) return null;

  const tabs = [
    { to: bookPath(slug), label: t("tabOverview"), end: true },
    {
      to: bookEditionsPath(slug),
      label: t("tabFilesEditions", { defaultValue: "Files & Editions" }),
      end: false,
    },
    { to: bookMetadataPath(slug), label: t("tabMetadata"), end: false },
    { to: bookJournalPath(slug), label: t("tabJournal"), end: false },
    { to: bookDnaPath(slug), label: t("tabDna"), end: false },
    { to: bookHistoryPath(slug), label: t("tabHistory"), end: false },
    {
      to: bookReviewPath(slug),
      label: t("tabReview"),
      end: false,
      id: "book-review-opener",
      "aria-haspopup": "dialog" as const,
    },
  ];

  return <WorkDetailTabNav tabs={tabs} aria-label={t("bookDetailTabs")} />;
}
