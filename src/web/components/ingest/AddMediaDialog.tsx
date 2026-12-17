import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../app/auth-context";
import { api } from "../../app/api";
import { Button } from "../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/Dialog";
import { PhysicalRegistrationDialog } from "../books/PhysicalRegistrationDialog";
import { UploadPanel } from "./UploadPanel";

export function AddMediaDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("ingest");
  const canUpload = usePermission(PERMISSIONS.INGEST_WRITE);
  const canPhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const canReadBooks = usePermission(PERMISSIONS.BOOKS_READ);
  const [physicalOpen, setPhysicalOpen] = useState(false);
  const [physicalEnabled, setPhysicalEnabled] = useState(false);

  useEffect(() => {
    if (!canPhysical || !canReadBooks) return;
    let active = true;
    void api<{ data: { physicalMediaManagementEnabled: boolean } }>(
      "/settings/library",
    )
      .then((response) => {
        if (active)
          setPhysicalEnabled(response.data.physicalMediaManagementEnabled);
      })
      .catch(() => {
        if (active) setPhysicalEnabled(false);
      });
    return () => {
      active = false;
    };
  }, [canPhysical, canReadBooks]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent aria-label={t("addContentTitle")}>
          <DialogHeader>
            <DialogTitle>{t("addContentTitle")}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <DialogDescription>{t("addMediaDescription")}</DialogDescription>
            {canUpload ? <UploadPanel /> : null}
            {canPhysical && canReadBooks && physicalEnabled ? (
              <section>
                <h3>{t("physicalCopyTitle")}</h3>
                <p>{t("physicalCopyDescription")}</p>
                <Button
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    setPhysicalOpen(true);
                  }}
                >
                  {t("physicalCopyAction")}
                </Button>
              </section>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={() => onOpenChange(false)}>
              {t("done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PhysicalRegistrationDialog
        open={physicalOpen}
        onOpenChange={setPhysicalOpen}
        showTrigger={false}
      />
    </>
  );
}
