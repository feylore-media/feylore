import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { NavBackLink } from "../../../../components/icons/NavLinks";
import { useTranslation } from "react-i18next";
import type { BookDetail } from "@shared/books";
import { PERMISSIONS } from "@shared/permissions";
import { api, formatApiError } from "../../../api";
import { useAuth, usePermission } from "../../../auth-context";
import { accountQueryScope } from "../../../../query/query-keys";
import { Button, ButtonLink } from "../../../../components/primitives";
import { EmptyState, LoadingState } from "../../../../components/states";
import { Notice } from "../../../../components/ui";
import { Icon } from "../../../../components/icons/Icon";
import { UiRefreshIcon } from "../../../../components/icons/ui-icons";
import { MetadataMatrixEditor } from "../../../../components/books/metadata-edit/MetadataMatrixEditor";
import { MetadataProviderFieldsSection } from "../../../../components/books/metadata-edit/MetadataProviderFieldsSection";
import { CustomMetadataFieldsEditor } from "../../../../components/books/metadata-edit/CustomMetadataFieldsEditor";
import { MetadataEditCollapsibleSection } from "../../../../components/books/metadata-edit/MetadataEditCollapsibleSection";
import { useBookMetadataEditor } from "../../../../hooks/books/useBookMetadataEditor";
import { useBookMetadataFetch } from "../../../../hooks/books/useBookMetadataFetch";
import { useBookCustomFieldsEditor } from "../../../../hooks/books/useBookCustomFieldsEditor";
import { bookMetadataPath, bookPath } from "../../../../routes/paths";
import styles from "../../../../components/books/metadata-edit/metadata-edit.module.css";
import detailStyles from "../../../../components/work-detail/work-detail.module.css";

export function BookMetadataEditPage() {
  const { t } = useTranslation("books");
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canWrite = usePermission(PERMISSIONS.BOOKS_WRITE);
  const [book, setBook] = useState<BookDetail | null>(null);
  const [bookError, setBookError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [fetchingProviders, setFetchingProviders] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    data: editorData,
    loading: editorLoading,
    reload: reloadEditor,
    sourceLabels,
    getFieldValue,
    editFieldValue,
    adoptProviderValue,
    toggleFieldLock,
    save: saveCanonical,
    hasUnsavedChanges: canonicalDirty,
    error: editorError,
  } = useBookMetadataEditor(canWrite ? slug : undefined);

  const { status: metadataFetchStatus } = useBookMetadataFetch(
    canWrite && book?.representations.some((r) => r.files.length > 0)
      ? slug
      : undefined,
    {
      onComplete: reloadEditor,
    },
  );

  const {
    fields: customFields,
    loading: customFieldsLoading,
    getFieldValue: getCustomFieldValue,
    editFieldValue: editCustomFieldValue,
    save: saveCustomFields,
    hasUnsavedChanges: customFieldsDirty,
  } = useBookCustomFieldsEditor(canWrite ? slug : undefined);

  useEffect(() => {
    if (!slug || !canWrite) return;
    let active = true;
    setBookError(null);
    void api<{ data: BookDetail }>(`/books/${encodeURIComponent(slug)}`)
      .then((r) => {
        if (active) setBook(r.data);
      })
      .catch((err) => {
        if (active) setBookError(formatApiError(err, t("bookNotFound")));
      });
    return () => {
      active = false;
    };
  }, [slug, t]);

  const hasProviderFields =
    (editorData?.providerSpecificFields.length ?? 0) > 0 &&
    (editorData?.providerSources.length ?? 0) > 0;
  const hasCustomFields = (customFields?.length ?? 0) > 0;
  const hasUnsavedChanges = canonicalDirty || customFieldsDirty;

  useEffect(() => {
    if (!hasUnsavedChanges && !saving) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsavedChanges, saving]);

  async function triggerProviderFetch() {
    if (!slug) return;
    setFetchingProviders(true);
    setError(null);
    try {
      await api(`/books/${encodeURIComponent(slug)}/metadata/fetch`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      reloadEditor();
    } catch (err) {
      setError(formatApiError(err, t("saveError")));
    } finally {
      setFetchingProviders(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!slug) return;
    setSaving(true);
    setError(null);

    try {
      if (canonicalDirty) {
        await saveCanonical();
      }
      if (customFieldsDirty) {
        await saveCustomFields();
      }
      if (user) {
        await queryClient.invalidateQueries({
          queryKey: [...accountQueryScope(user), "books"],
        });
      }
      navigate(bookPath(slug));
    } catch (err) {
      setError(formatApiError(err, t("saveError")));
    } finally {
      setSaving(false);
    }
  }

  if (!slug) return null;
  if (!canWrite) {
    return (
      <div className={detailStyles.detailWorkspace}>
        <NavBackLink to={bookMetadataPath(slug)}>
          {t("tabMetadata", { defaultValue: "Metadata" })}
        </NavBackLink>
        <Notice
          tone="info"
          title={t("metadataEditUnauthorizedTitle", {
            defaultValue: "Read-only metadata access",
          })}
        >
          {t("metadataEditUnauthorizedBody", {
            defaultValue:
              "Your account has read-only access to this book. Bibliographic and format details are available on the Metadata and Files & Editions tabs.",
          })}
        </Notice>
        <div>
          <ButtonLink to={bookMetadataPath(slug)}>
            {t("viewMetadataReadOnly", { defaultValue: "View Metadata" })}
          </ButtonLink>
        </div>
      </div>
    );
  }
  if (bookError) {
    return (
      <div className={detailStyles.detailWorkspace}>
        <EmptyState ns="books" titleKey="bookNotFound" />
        <Notice tone="danger">{bookError}</Notice>
        <ButtonLink to="/books/library">{t("backToLibrary")}</ButtonLink>
      </div>
    );
  }
  if (!book || editorLoading || customFieldsLoading) return <LoadingState />;

  const displayError = error ?? editorError;

  return (
    <div className={`${detailStyles.detailWorkspace} ${styles.editorPage}`}>
      <NavBackLink to={bookPath(slug)}>{book.title}</NavBackLink>

      <div className={detailStyles.editionsToolbar}>
        <div>
          <h1 className={detailStyles.identityTitle}>
            {t("editMetadataTitle")}
          </h1>
          <p className={styles.fetchingNote}>{t("metadataEditorHelp")}</p>
        </div>
        <Button
          type="button"
          onClick={() => void triggerProviderFetch()}
          disabled={fetchingProviders || metadataFetchStatus === "fetching"}
        >
          <Icon icon={UiRefreshIcon} size="sm" />
          <span>
            {fetchingProviders || metadataFetchStatus === "fetching"
              ? t("metadataFetching")
              : t("fetchMetadataProviders", {
                  defaultValue: "Fetch from providers",
                })}
          </span>
        </Button>
      </div>

      {displayError && <Notice tone="danger">{displayError}</Notice>}

      <form className={styles.editorSection} onSubmit={(e) => void onSubmit(e)}>
        <MetadataEditCollapsibleSection
          title={t("metadataSectionStandard")}
          defaultOpen
        >
          {editorData ? (
            <MetadataMatrixEditor
              data={editorData}
              coverTitle={book.title}
              sourceLabels={sourceLabels}
              getFieldValue={getFieldValue}
              onFieldChange={editFieldValue}
              onToggleLock={(fieldId) => void toggleFieldLock(fieldId)}
              onAdopt={adoptProviderValue}
            />
          ) : (
            <p className={styles.fetchingNote}>{t("metadataEditorEmpty")}</p>
          )}
        </MetadataEditCollapsibleSection>

        {hasProviderFields && editorData && (
          <MetadataEditCollapsibleSection
            title={t("metadataSectionProviderFields")}
            defaultOpen={hasProviderFields}
          >
            <MetadataProviderFieldsSection data={editorData} />
          </MetadataEditCollapsibleSection>
        )}

        {hasCustomFields && customFields && (
          <MetadataEditCollapsibleSection
            title={t("metadataSectionCustomFields")}
            defaultOpen={hasCustomFields}
          >
            <CustomMetadataFieldsEditor
              fields={customFields}
              getFieldValue={getCustomFieldValue}
              onFieldChange={editCustomFieldValue}
              disabled={saving}
            />
          </MetadataEditCollapsibleSection>
        )}

        <div className={styles.editorActions}>
          <Button
            type="submit"
            variant="primary"
            disabled={saving || !hasUnsavedChanges}
          >
            {saving ? t("saving", { defaultValue: "Saving…" }) : t("save")}
          </Button>
          <Button type="button" onClick={() => navigate(bookPath(slug))}>
            {t("cancel")}
          </Button>
        </div>
      </form>
    </div>
  );
}
