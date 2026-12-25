import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { Button, Switch } from "../primitives";
import { StatusIndicator } from "../ui";
import { Icon } from "../icons/Icon";
import {
  UiAdminIcon,
  UiBackIcon,
  UiBookmarkIcon,
  UiClubsIcon,
  UiForwardIcon,
  UiGridViewIcon,
  UiInfoIcon,
  UiNotesIcon,
  UiPlayIcon,
  UiSettingsIcon,
  UiVisibilitySharedIcon,
} from "../icons/ui-icons";
import { SETTINGS_NAV_GROUPS, type SettingsNavIconKey } from "./settings-nav";
import styles from "./settings.module.css";

const NAV_ICON_MAP: Record<SettingsNavIconKey, typeof UiSettingsIcon> = {
  account: UiClubsIcon,
  security: UiAdminIcon,
  devices: UiSettingsIcon,
  profile: UiVisibilitySharedIcon,
  privacy: UiAdminIcon,
  activity: UiPlayIcon,
  appearance: UiGridViewIcon,
  language: UiInfoIcon,
  library: UiBookmarkIcon,
  ratings: UiBookmarkIcon,
  reader: UiNotesIcon,
  playback: UiPlayIcon,
  downloads: UiBookmarkIcon,
  notifications: UiInfoIcon,
  connections: UiSettingsIcon,
  metadata: UiNotesIcon,
  imports: UiBookmarkIcon,
};

export function SettingsPageShell({
  wide = false,
  children,
}: {
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={wide ? styles.settingsPageWide : styles.settingsPage}>
      {children}
    </div>
  );
}

export function SettingsPageHeader({
  title,
  description,
  actions,
  showBackOnMobile = true,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  showBackOnMobile?: boolean;
}) {
  const { t } = useTranslation(["settings", "common"]);
  return (
    <header className={styles.pageHeader}>
      <div className={styles.pageHeaderText}>
        {showBackOnMobile ? (
          <Link to="/settings" className={styles.mobileBackLink}>
            <Icon icon={UiBackIcon} size="sm" />
            <span>
              {t("settings:allSettings", { defaultValue: "All settings" })}
            </span>
          </Link>
        ) : null}
        <h2 className={styles.pageTitle}>{title}</h2>
        {description ? (
          <p className={styles.pageDescription}>{description}</p>
        ) : null}
      </div>
      {actions ? <div className={styles.actionsRow}>{actions}</div> : null}
    </header>
  );
}

export function SettingsFeedbackBanner({
  message,
  isError = false,
}: {
  message: string;
  isError?: boolean;
}) {
  if (isError) {
    return (
      <div className={styles.feedbackError} role="alert">
        <StatusIndicator role="danger" variant="dot" label={message} />
      </div>
    );
  }
  return (
    <div className={styles.feedbackInline} role="status">
      <StatusIndicator role="success" variant="dot" label={message} />
    </div>
  );
}

export function SettingsInheritanceRow({
  isOverridden,
  inheritedLabel,
  overrideLabel,
  onReset,
  resetLabel,
  disabled = false,
}: {
  isOverridden: boolean;
  inheritedLabel?: string;
  overrideLabel?: string;
  onReset?: () => void;
  resetLabel?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation("settings");
  return (
    <div className={styles.inheritanceRow}>
      <StatusIndicator
        role={isOverridden ? "accent" : "neutral"}
        variant="soft"
        label={
          isOverridden
            ? (overrideLabel ??
              t("personalOverride", { defaultValue: "Personal override" }))
            : (inheritedLabel ??
              t("followingInstanceDefault", {
                defaultValue: "Following instance default",
              }))
        }
      />
      {isOverridden && onReset ? (
        <Button type="button" onClick={onReset} disabled={disabled}>
          {resetLabel ??
            t("resetToDefault", { defaultValue: "Reset to default" })}
        </Button>
      ) : null}
    </div>
  );
}

export function SettingsRow({
  label,
  htmlFor,
  description,
  children,
}: {
  label: string;
  htmlFor?: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.settingRow}>
      <div className={styles.settingRowText}>
        <label htmlFor={htmlFor} className={styles.toggleLabel}>
          {label}
        </label>
        {description ? (
          <p className={styles.toggleDescription}>{description}</p>
        ) : null}
      </div>
      <div className={styles.settingRowControl}>{children}</div>
    </div>
  );
}

export function SettingsToggleRow({
  id,
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  id?: string;
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className={styles.toggleRow}>
      <div className={styles.toggleText}>
        <label htmlFor={id} className={styles.toggleLabel}>
          {label}
        </label>
        {description ? (
          <p className={styles.toggleDescription}>{description}</p>
        ) : null}
      </div>
      <Switch
        id={id}
        isSelected={checked}
        onChange={onChange}
        isDisabled={disabled}
      />
    </div>
  );
}

export function SettingsDirectory() {
  const { t } = useTranslation(["settings", "common"]);
  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("common:settings")}
        description={t("settingsDirectoryHelp", {
          defaultValue:
            "Manage your account, profile, privacy, appearance, and playback preferences.",
        })}
        showBackOnMobile={false}
      />
      <div className={styles.directory}>
        {SETTINGS_NAV_GROUPS.map((group) => (
          <section key={group.key} className={styles.directoryGroup}>
            <h3 className={styles.directoryGroupTitle}>
              {t(`settings:${group.key}`, { defaultValue: group.defaultLabel })}
            </h3>
            <div className={styles.directoryList}>
              {group.items.map((item) => (
                <Link
                  key={item.key}
                  to={item.to}
                  className={styles.directoryItem}
                >
                  <span className={styles.directoryItemIcon} aria-hidden="true">
                    <Icon icon={NAV_ICON_MAP[item.icon]} size="sm" />
                  </span>
                  <span className={styles.directoryItemBody}>
                    <span className={styles.directoryItemTitle}>
                      {t(`settings:${item.key}`, {
                        defaultValue: item.defaultLabel,
                      })}
                    </span>
                    {item.defaultDescription ? (
                      <span className={styles.directoryItemDesc}>
                        {t(`settings:${item.key}Desc`, {
                          defaultValue: item.defaultDescription,
                        })}
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={styles.directoryItemChevron}
                    aria-hidden="true"
                  >
                    <Icon icon={UiForwardIcon} size="sm" />
                  </span>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </SettingsPageShell>
  );
}
