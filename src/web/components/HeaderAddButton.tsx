import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../app/auth-context";
import { Button } from "./primitives";
import { Icon } from "./icons/Icon";
import { UiAddIcon } from "./icons/ui-icons";
import { AddMediaDialog } from "./ingest/AddMediaDialog";
import styles from "./HeaderAddButton.module.css";

export function HeaderAddButton() {
  const { t } = useTranslation("nav");
  const canUpload = usePermission(PERMISSIONS.INGEST_WRITE);
  const canRegisterPhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const [open, setOpen] = useState(false);
  if (!canUpload && !canRegisterPhysical) return null;

  return (
    <>
      <Button
        type="button"
        className={styles.addButton}
        aria-label={t("add")}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon icon={UiAddIcon} size="sm" className={styles.icon} />
      </Button>
      <AddMediaDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
