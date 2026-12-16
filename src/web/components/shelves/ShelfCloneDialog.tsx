import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { ShelfCloneOptions, ShelfClonePreview } from "@shared/shelves";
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
  DialogTrigger,
} from "../ui/Dialog";

export function ShelfCloneDialog({
  shelfId,
  shelfName,
}: {
  shelfId: string;
  shelfName: string;
}) {
  const { t } = useTranslation("shelves");
  const navigate = useNavigate();
  const canClone = usePermission(PERMISSIONS.SHELVES_WRITE);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(`${shelfName} (copy)`.slice(0, 120));
  const [includeDescendants, setIncludeDescendants] = useState(false);
  const [copyOrders, setCopyOrders] = useState(false);
  const [preserveAppearance, setPreserveAppearance] = useState(true);
  const [preview, setPreview] = useState<ShelfClonePreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setPreview(null);
    setPreviewing(true);
    setError(false);
    const options: ShelfCloneOptions = {
      name: name.trim() || undefined,
      includeDescendants,
      copyOrders,
      preserveAppearance,
    };
    void api<{ data: ShelfClonePreview }>(`/shelves/${shelfId}/clone/preview`, {
      method: "POST",
      body: JSON.stringify(options),
    })
      .then((result) => {
        if (active) setPreview(result.data);
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setPreviewing(false);
      });
    return () => {
      active = false;
    };
  }, [copyOrders, includeDescendants, name, open, preserveAppearance, shelfId]);

  async function cloneShelf() {
    setWorking(true);
    setError(false);
    try {
      const options: ShelfCloneOptions = {
        name: name.trim(),
        includeDescendants,
        copyOrders,
        preserveAppearance,
      };
      const result = await api<{
        data: { id: string; kind?: "basic" | "universe" };
      }>(`/shelves/${shelfId}/clone`, {
        method: "POST",
        body: JSON.stringify(options),
      });
      setOpen(false);
      navigate(
        result.data.kind === "universe"
          ? `/universes/${result.data.id}`
          : `/shelves/${result.data.id}`,
      );
    } catch {
      setError(true);
    } finally {
      setWorking(false);
    }
  }

  if (!canClone) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button">{t("cloneShelf")}</Button>
      </DialogTrigger>
      <DialogContent aria-label={t("cloneShelfTitle")}>
        <DialogHeader>
          <DialogTitle>{t("cloneShelfTitle")}</DialogTitle>
        </DialogHeader>
        <DialogDescription>{t("cloneShelfDescription")}</DialogDescription>
        <DialogBody>
          <label>
            {t("cloneShelfName")}
            <input
              value={name}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={includeDescendants}
              onChange={(event) => setIncludeDescendants(event.target.checked)}
            />
            {t("cloneShelfDescendants")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={copyOrders}
              onChange={(event) => setCopyOrders(event.target.checked)}
            />
            {t("cloneShelfOrders")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={preserveAppearance}
              onChange={(event) => setPreserveAppearance(event.target.checked)}
            />
            {t("cloneShelfAppearance")}
          </label>
          <p role="status">
            {previewing
              ? t("cloneShelfPreviewing")
              : preview
                ? t("cloneShelfPreview", {
                    descendants: preview.descendantCount,
                    items: preview.directItemCount,
                    exclusions: preview.exclusionCount,
                    orders: preview.orderCount,
                  })
                : ""}
          </p>
          {error && <p role="alert">{t("cloneShelfFailed")}</p>}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            disabled={working || previewing || !preview || !name.trim()}
            onClick={() => void cloneShelf()}
          >
            {working ? t("cloneShelfWorking") : t("cloneShelfConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
