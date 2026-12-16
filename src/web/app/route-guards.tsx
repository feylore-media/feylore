import { Navigate } from "react-router";
import { getAdminSection } from "@shared/admin-sections";
import { ADMIN_AREA_PERMISSIONS, type Permission } from "@shared/permissions";
import { LoadingState } from "../components/states";
import {
  DisabledModulePage,
  ForbiddenPage,
  UnavailablePage,
} from "../components/StatusPage";
import { useTranslation } from "react-i18next";
import { useAuth, useAnyPermission, usePermission } from "./auth-context";
import { useModules, type AppModuleId } from "./modules-context";

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading, error, refresh } = useAuth();
  const { t } = useTranslation("common");
  if (loading) return <LoadingState />;
  if (error) {
    if (error === "forbidden") {
      return <ForbiddenPage detail={t(`bootstrap.${error}`)} />;
    }
    return (
      <UnavailablePage
        detail={t(`bootstrap.${error}`)}
        onRetry={() => void refresh()}
      />
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: React.ReactNode;
}) {
  const can = usePermission(permission);
  if (!can) {
    return <ForbiddenPage />;
  }
  return <>{children}</>;
}

export function RequireMetadataAccess({
  children,
}: {
  children: React.ReactNode;
}) {
  const permission = getAdminSection("metadataProviders")?.permission;
  if (!permission) return <>{children}</>;
  return (
    <RequirePermission permission={permission}>{children}</RequirePermission>
  );
}

export function RequireAdminAccess({
  children,
}: {
  children: React.ReactNode;
}) {
  const can = useAnyPermission(ADMIN_AREA_PERMISSIONS);
  if (!can) return <ForbiddenPage />;
  return <>{children}</>;
}

export function AdminSectionRoute({
  sectionId,
  children,
}: {
  sectionId: string;
  children: React.ReactNode;
}) {
  const section = getAdminSection(sectionId);
  if (!section?.permission) return <>{children}</>;
  return (
    <RequirePermission permission={section.permission}>
      {children}
    </RequirePermission>
  );
}

export function RequireModuleEnabled({
  moduleId,
  children,
}: {
  moduleId: AppModuleId;
  children: React.ReactNode;
}) {
  const { loading, error, refresh, isModuleEnabled } = useModules();
  if (loading) return <LoadingState />;
  if (error) {
    return <UnavailablePage onRetry={() => void refresh()} />;
  }
  if (!isModuleEnabled(moduleId)) {
    return <DisabledModulePage moduleId={moduleId} />;
  }
  return <>{children}</>;
}
