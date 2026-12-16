import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Slider,
} from "../ui";
import { Button } from "../primitives";
import styles from "./AvatarCropDialog.module.css";

const VIEWPORT_W = 360;
const VIEWPORT_H = 120;
const OUTPUT_W = 1200;
const OUTPUT_H = 400;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

export interface BannerCropDialogProps {
  open: boolean;
  file: File | null;
  saving?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (croppedFile: File) => void | Promise<void>;
}

/**
 * Accessible 3:1 wide banner cropper (1200×400 output) built on UI 1.0 Dialog & Slider.
 * Re-encodes via canvas (WebP/PNG), complemented by authoritative server-side EXIF stripping.
 */
export function BannerCropDialog({
  open,
  file,
  saving = false,
  error = null,
  onCancel,
  onConfirm,
}: BannerCropDialogProps) {
  const { t } = useTranslation("settings");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const [natural, setNatural] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const clampOffsets = useCallback(
    (
      dims: { width: number; height: number },
      nextZoom: number,
      nx: number,
      ny: number,
    ) => {
      const baseScale = Math.max(
        VIEWPORT_W / dims.width,
        VIEWPORT_H / dims.height,
      );
      const drawW = dims.width * baseScale * nextZoom;
      const drawH = dims.height * baseScale * nextZoom;
      const maxX = Math.max(0, (drawW - VIEWPORT_W) / 2);
      const maxY = Math.max(0, (drawH - VIEWPORT_H) / 2);
      return {
        x: Math.max(-maxX, Math.min(maxX, nx)),
        y: Math.max(-maxY, Math.min(maxY, ny)),
      };
    },
    [],
  );

  useEffect(() => {
    if (!open || !file) {
      setNatural(null);
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
      setLocalError(null);
      imageRef.current = null;
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      imageRef.current = img;
      setNatural({ width: img.naturalWidth, height: img.naturalHeight });
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
      setLocalError(null);
    };
    img.onerror = () => {
      setLocalError(
        t("bannerLoadError", { defaultValue: "Could not read image file." }),
      );
    };
    img.src = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [open, file, t]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img || !natural) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const baseScale = Math.max(
      VIEWPORT_W / natural.width,
      VIEWPORT_H / natural.height,
    );
    const drawW = natural.width * baseScale * zoom;
    const drawH = natural.height * baseScale * zoom;
    const dx = (VIEWPORT_W - drawW) / 2 + offsetX;
    const dy = (VIEWPORT_H - drawH) / 2 + offsetY;
    ctx.clearRect(0, 0, VIEWPORT_W, VIEWPORT_H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, dx, dy, drawW, drawH);
  }, [natural, zoom, offsetX, offsetY]);

  async function handleConfirm() {
    const img = imageRef.current;
    if (!img || !natural) return;
    setExporting(true);
    setLocalError(null);
    try {
      const out = document.createElement("canvas");
      out.width = OUTPUT_W;
      out.height = OUTPUT_H;
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");

      const baseScale = Math.max(
        VIEWPORT_W / natural.width,
        VIEWPORT_H / natural.height,
      );
      const scaleRatio = OUTPUT_W / VIEWPORT_W;
      const drawW = natural.width * baseScale * zoom * scaleRatio;
      const drawH = natural.height * baseScale * zoom * scaleRatio;
      const dx = (OUTPUT_W - drawW) / 2 + offsetX * scaleRatio;
      const dy = (OUTPUT_H - drawH) / 2 + offsetY * scaleRatio;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, dx, dy, drawW, drawH);

      const blob = await new Promise<Blob | null>((resolve) =>
        out.toBlob((b) => resolve(b), "image/webp", 0.9),
      ).then(
        (b) =>
          b ??
          new Promise<Blob | null>((resolve) =>
            out.toBlob((p) => resolve(p), "image/png"),
          ),
      );
      if (!blob) throw new Error("Could not export banner image");
      const ext = blob.type === "image/webp" ? "webp" : "png";
      await onConfirm(new File([blob], `banner.${ext}`, { type: blob.type }));
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : t("bannerExportError", {
              defaultValue: "Could not prepare banner image for upload.",
            }),
      );
    } finally {
      setExporting(false);
    }
  }

  const busy = saving || exporting;
  const activeError = error ?? localError;

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => !isOpen && !busy && onCancel()}
    >
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>
            {t("cropBannerTitle", { defaultValue: "Frame profile banner" })}
          </DialogTitle>
          <DialogDescription>
            {t("cropBannerDescription", {
              defaultValue:
                "Drag or use arrow keys to position your 3:1 banner. Metadata is stripped on upload.",
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className={styles.stageCol}>
            <div
              role="application"
              tabIndex={0}
              aria-label={t("cropBannerStage", {
                defaultValue: "Banner crop area",
              })}
              style={{
                width: VIEWPORT_W,
                height: VIEWPORT_H,
                maxWidth: "100%",
                overflow: "hidden",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--color-border)",
                cursor: "grab",
                touchAction: "none",
              }}
              onPointerDown={(e) => {
                if (!natural) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                dragRef.current = {
                  pointerId: e.pointerId,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: offsetX,
                  origY: offsetY,
                };
              }}
              onPointerMove={(e) => {
                if (!dragRef.current || !natural) return;
                const next = clampOffsets(
                  natural,
                  zoom,
                  dragRef.current.origX + (e.clientX - dragRef.current.startX),
                  dragRef.current.origY + (e.clientY - dragRef.current.startY),
                );
                setOffsetX(next.x);
                setOffsetY(next.y);
              }}
              onPointerUp={() => {
                dragRef.current = null;
              }}
              onKeyDown={(e) => {
                if (!natural) return;
                const step = 12;
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  const next = clampOffsets(
                    natural,
                    zoom,
                    offsetX - step,
                    offsetY,
                  );
                  setOffsetX(next.x);
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  const next = clampOffsets(
                    natural,
                    zoom,
                    offsetX + step,
                    offsetY,
                  );
                  setOffsetX(next.x);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  const next = clampOffsets(
                    natural,
                    zoom,
                    offsetX,
                    offsetY - step,
                  );
                  setOffsetY(next.y);
                } else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  const next = clampOffsets(
                    natural,
                    zoom,
                    offsetX,
                    offsetY + step,
                  );
                  setOffsetY(next.y);
                }
              }}
            >
              <canvas
                ref={canvasRef}
                width={VIEWPORT_W}
                height={VIEWPORT_H}
                style={{ width: "100%", height: "100%", display: "block" }}
              />
            </div>
            <div className={styles.zoomRow}>
              <Slider
                id="banner-crop-zoom"
                label={t("avatarZoom", { defaultValue: "Zoom" })}
                minValue={MIN_ZOOM}
                maxValue={MAX_ZOOM}
                step={0.05}
                value={zoom}
                isDisabled={!natural || busy}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                className={styles.zoomSlider}
                onChange={(nextZoom) => {
                  setZoom(nextZoom);
                  if (natural) {
                    const clamped = clampOffsets(
                      natural,
                      nextZoom,
                      offsetX,
                      offsetY,
                    );
                    setOffsetX(clamped.x);
                    setOffsetY(clamped.y);
                  }
                }}
              />
              <Button
                type="button"
                disabled={!natural || busy}
                onClick={() => {
                  setZoom(1);
                  setOffsetX(0);
                  setOffsetY(0);
                }}
              >
                {t("reset", { defaultValue: "Reset" })}
              </Button>
            </div>
            <p className={styles.hint}>
              {t("cropBannerHint", {
                defaultValue:
                  "Exported as a 1200×400 wide banner image with EXIF metadata removed.",
              })}
            </p>
          </div>
          {activeError && (
            <p role="alert" className={styles.error}>
              {activeError}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" disabled={busy} onClick={onCancel}>
            {t("cancel", { defaultValue: "Cancel" })}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!natural || busy}
            onClick={() => void handleConfirm()}
          >
            {busy
              ? t("saving", { defaultValue: "Saving…" })
              : t("saveBanner", { defaultValue: "Save banner" })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
