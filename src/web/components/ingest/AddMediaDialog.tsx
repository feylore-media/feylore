import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../app/auth-context";
import { api } from "../../app/api";
import { Tab, TabList, TabPanel, Tabs } from "../ui/Tabs";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "../ui/Dialog";
import { PhysicalRegistrationDialog } from "../books/PhysicalRegistrationDialog";
import { UploadPanel } from "./UploadPanel";
import styles from "./add-media-dialog.module.css";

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
  const [physicalEnabled, setPhysicalEnabled] = useState(false);
  const [activeTab, setActiveTab] = useState("upload");
  const [registrationBusy, setRegistrationBusy] = useState(false);
  const effectiveTab = canUpload ? activeTab : "physical";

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
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!registrationBusy) onOpenChange(nextOpen);
        }}
      >
        <DialogContent size="compactWide" aria-label={t("addContentTitle")}>
          <DialogHeader>
            <DialogTitle>{t("addContentTitle")}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className={styles.compactBody}>
              <Tabs
                selectedKey={effectiveTab}
                onSelectionChange={(key) => {
                  if (!registrationBusy) setActiveTab(String(key));
                }}
                className={styles.tabs}
              >
                <TabList
                  aria-label={t("addMediaTabs")}
                  className={styles.tabList}
                >
                  {canUpload ? (
                    <Tab id="upload">{t("uploadFilesTab")}</Tab>
                  ) : null}
                  {canPhysical && canReadBooks && physicalEnabled ? (
                    <Tab id="physical">{t("physicalCopyTab")}</Tab>
                  ) : null}
                </TabList>
                {canUpload ? (
                  <TabPanel id="upload">
                    <UploadPanel onNavigate={() => onOpenChange(false)} />
                  </TabPanel>
                ) : null}
                {canPhysical && canReadBooks && physicalEnabled ? (
                  <TabPanel id="physical">
                    <PhysicalRegistrationDialog
                      open={open && effectiveTab === "physical"}
                      onOpenChange={onOpenChange}
                      onRegistrationBusyChange={setRegistrationBusy}
                      showTrigger={false}
                      embedded
                    />
                  </TabPanel>
                ) : null}
              </Tabs>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
