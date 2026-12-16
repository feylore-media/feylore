import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../app/auth-context";
import { Button } from "./primitives";
import styles from "./StatusPage.module.css";

export interface StatusPageProps {
  code?: string;
  title: string;
  detail: string;
  role?: "status" | "alert";
  actions?: ReactNode;
}

export function StatusPage({
  code,
  title,
  detail,
  role = "status",
  actions,
}: StatusPageProps) {
  return (
    <section className={styles.container} role={role} aria-live="polite">
      {code && <p className={styles.eyebrow}>{code}</p>}
      <h1 className={styles.title}>{title}</h1>
      <p className={styles.detail}>{detail}</p>
      {actions && <div className={styles.actions}>{actions}</div>}
    </section>
  );
}

export function NotFoundPage({
  title,
  detail,
}: {
  title?: string;
  detail?: string;
}) {
  const { t } = useTranslation(["common", "nav"]);
  const navigate = useNavigate();

  return (
    <StatusPage
      code="404"
      title={
        title ?? t("common:notFoundTitle", { defaultValue: "Page not found" })
      }
      detail={
        detail ??
        t("common:notFoundDetail", {
          defaultValue:
            "The shelf, item, or page you requested could not be found in this library.",
        })
      }
      actions={
        <>
          <Link to="/" className={`${styles.linkAction} ${styles.primaryLink}`}>
            {t("nav:home", { defaultValue: "Home" })}
          </Link>
          <Button type="button" onClick={() => navigate(-1)}>
            {t("common:goBack", { defaultValue: "Go back" })}
          </Button>
          <Link to="/search" className={styles.linkAction}>
            {t("common:search", { defaultValue: "Search" })}
          </Link>
        </>
      }
    />
  );
}

export function ForbiddenPage({
  title,
  detail,
}: {
  title?: string;
  detail?: string;
}) {
  const { t } = useTranslation(["common", "nav"]);

  return (
    <StatusPage
      code="403"
      role="alert"
      title={
        title ??
        t("common:forbiddenTitle", { defaultValue: "Access restricted" })
      }
      detail={
        detail ??
        t("common:forbiddenDetail", {
          defaultValue:
            "Your account does not have permission to open this area. You can review your assigned roles under Account settings.",
        })
      }
      actions={
        <>
          <Link to="/" className={`${styles.linkAction} ${styles.primaryLink}`}>
            {t("nav:home", { defaultValue: "Home" })}
          </Link>
          <Link to="/settings/account" className={styles.linkAction}>
            {t("common:accountPermissionsLink", {
              defaultValue: "Account & permissions",
            })}
          </Link>
        </>
      }
    />
  );
}

export function DisabledModulePage({
  moduleId,
  moduleName,
}: {
  moduleId: string;
  moduleName?: string;
}) {
  const { t } = useTranslation(["common", "nav", "metadata"]);
  const canManageModules = usePermission(PERMISSIONS.SYSTEM_SETTINGS_READ);
  const label =
    moduleName ??
    t(`metadata:modules.${moduleId}`, {
      defaultValue: moduleId.toUpperCase(),
    });

  return (
    <StatusPage
      code={t("common:moduleDisabledCode", { defaultValue: "Module disabled" })}
      title={t("common:moduleDisabledTitle", {
        defaultValue: "{{module}} is currently disabled",
        module: label,
      })}
      detail={t("common:moduleDisabledDetail", {
        defaultValue:
          "This library module is turned off for this instance. Existing records are preserved and will reappear if an administrator enables the module.",
      })}
      actions={
        <>
          <Link to="/" className={`${styles.linkAction} ${styles.primaryLink}`}>
            {t("nav:home", { defaultValue: "Home" })}
          </Link>
          {canManageModules && (
            <Link to="/admin/library/modules" className={styles.linkAction}>
              {t("common:manageModulesLink", {
                defaultValue: "Manage modules in Administration",
              })}
            </Link>
          )}
        </>
      }
    />
  );
}

export function UnavailablePage({
  code = "503",
  title,
  detail,
  onRetry,
}: {
  code?: string;
  title?: string;
  detail?: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation(["common", "nav"]);

  return (
    <StatusPage
      code={code}
      role="alert"
      title={
        title ??
        t("common:unavailableTitle", {
          defaultValue: "Temporarily unavailable",
        })
      }
      detail={
        detail ??
        t("common:unavailableDetail", {
          defaultValue:
            "This part of Feylore cannot be reached right now. Please try again in a moment.",
        })
      }
      actions={
        <>
          {onRetry && (
            <Button type="button" variant="primary" onClick={onRetry}>
              {t("common:retry", { defaultValue: "Retry" })}
            </Button>
          )}
          <Link
            to="/"
            className={`${styles.linkAction} ${!onRetry ? styles.primaryLink : ""}`}
          >
            {t("nav:home", { defaultValue: "Home" })}
          </Link>
        </>
      }
    />
  );
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class AppErrorBoundary extends Component<
  { children: ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error is contained to the boundary; user can reload or return home.
  }

  render() {
    if (this.state.hasError) {
      return (
        <StatusPage
          code="503"
          role="alert"
          title="Something went wrong"
          detail="An unexpected display error interrupted this view. Reloading the page or returning home should recover your session."
          actions={
            <>
              <Button
                type="button"
                variant="primary"
                onClick={() => window.location.reload()}
              >
                Reload page
              </Button>
              <a href="/" className={styles.linkAction}>
                Home
              </a>
            </>
          }
        />
      );
    }
    return this.props.children;
  }
}
