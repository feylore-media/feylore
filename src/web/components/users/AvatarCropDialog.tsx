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
} from "../ui/Dialog";
import { Button } from "../primitives";
import {
  AVATAR_MAX_ZOOM,
  AVATAR_MIN_ZOOM,
  AVATAR_OUTPUT_SIZE,
  clampCropState,
  computeSourceCropRect,
  type CropState,
  type ImageDimensions,
} from "./avatar-crop-math";
import styles from "./AvatarCropDialog.module.css";

const VIEWPORT_SIZE = 280;
const KEYBOARD_PAN_STEP = 12;

export interface AvatarCropDialogProps {
  open: boolean;
  file: File | null;
  saving?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (croppedFile: File) => void | Promise<void>;
}

export function AvatarCropDialog({
  open,
  file,
  saving = false,
  error = null,
  onCancel,
  onConfirm,
}: AvatarCropDialogProps) {
  const { t } = useTranslation("settings");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originOffsetX: number;
    originOffsetY: number;
  } | null>(null);

  const [natural, setNatural] = useState<ImageDimensions | null>(null);
  const [crop, setCrop] = useState<CropState>({
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
  });
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Load selected file via Data URL (compatible with strict CSP img-src 'self' data:).
  useEffect(() => {
    if (!open || !file) {
      imageRef.current = null;
      setNatural(null);
      setPreviewUrl(null);
      setLocalError(null);
      return;
    }

    let cancelled = false;
    setLocalError(null);
    setCrop({ zoom: 1, offsetX: 0, offsetY: 0 });

    const reader = new FileReader();
    reader.onload = () => {
      if (cancelled) return;
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      if (!dataUrl) {
        setLocalError(
          t("avatarReadError", {
            defaultValue: "Could not read the selected image.",
          }),
        );
        return;
      }
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        if (img.naturalWidth < 1 || img.naturalHeight < 1) {
          setLocalError(
            t("avatarReadError", {
              defaultValue: "Could not read the selected image.",
            }),
          );
          return;
        }
        imageRef.current = img;
        setNatural({ width: img.naturalWidth, height: img.naturalHeight });
      };
      img.onerror = () => {
        if (cancelled) return;
        setLocalError(
          t("avatarInvalidImage", {
            defaultValue: "Selected file is not a valid image.",
          }),
        );
      };
      img.src = dataUrl;
    };
    reader.onerror = () => {
      if (!cancelled) {
        setLocalError(
          t("avatarReadError", {
            defaultValue: "Could not read the selected image.",
          }),
        );
      }
    };
    reader.readAsDataURL(file);

    return () => {
      cancelled = true;
    };
  }, [open, file, t]);

  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img || !natural) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = computeSourceCropRect(natural, VIEWPORT_SIZE, crop);
    ctx.clearRect(0, 0, VIEWPORT_SIZE, VIEWPORT_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      img,
      rect.sx,
      rect.sy,
      rect.sWidth,
      rect.sHeight,
      0,
      0,
      VIEWPORT_SIZE,
      VIEWPORT_SIZE,
    );
    try {
      setPreviewUrl(canvas.toDataURL("image/png"));
    } catch {
      setPreviewUrl(null);
    }
  }, [natural, crop]);

  useEffect(() => {
    drawCanvas();
  }, [drawCanvas]);

  const updateCrop = useCallback(
    (updater: (prev: CropState) => CropState) => {
      setCrop((prev) => {
        const next = updater(prev);
        return natural ? clampCropState(natural, VIEWPORT_SIZE, next) : next;
      });
    },
    [natural],
  );

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!natural) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originOffsetX: crop.offsetX,
      originOffsetY: crop.offsetY,
    };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    updateCrop((prev) => ({
      ...prev,
      offsetX: drag.originOffsetX + dx,
      offsetY: drag.originOffsetY + dy,
    }));
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!natural) return;
    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault();
        updateCrop((p) => ({ ...p, offsetX: p.offsetX - KEYBOARD_PAN_STEP }));
        break;
      case "ArrowRight":
        e.preventDefault();
        updateCrop((p) => ({ ...p, offsetX: p.offsetX + KEYBOARD_PAN_STEP }));
        break;
      case "ArrowUp":
        e.preventDefault();
        updateCrop((p) => ({ ...p, offsetY: p.offsetY - KEYBOARD_PAN_STEP }));
        break;
      case "ArrowDown":
        e.preventDefault();
        updateCrop((p) => ({ ...p, offsetY: p.offsetY + KEYBOARD_PAN_STEP }));
        break;
      case "+":
      case "=":
        e.preventDefault();
        updateCrop((p) => ({ ...p, zoom: p.zoom + 0.1 }));
        break;
      case "-":
        e.preventDefault();
        updateCrop((p) => ({ ...p, zoom: p.zoom - 0.1 }));
        break;
    }
  }

  async function handleConfirm() {
    const img = imageRef.current;
    if (!img || !natural) return;
    setExporting(true);
    setLocalError(null);
    try {
      const out = document.createElement("canvas");
      out.width = AVATAR_OUTPUT_SIZE;
      out.height = AVATAR_OUTPUT_SIZE;
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");

      const rect = computeSourceCropRect(natural, VIEWPORT_SIZE, crop);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(
        img,
        rect.sx,
        rect.sy,
        rect.sWidth,
        rect.sHeight,
        0,
        0,
        AVATAR_OUTPUT_SIZE,
        AVATAR_OUTPUT_SIZE,
      );

      // Re-encoding via canvas strips EXIF metadata and guarantees safe dimensions.
      const blob = await new Promise<Blob | null>((resolve) => {
        out.toBlob((result) => resolve(result), "image/webp", 0.9);
      }).then(
        (webpBlob) =>
          webpBlob ??
          new Promise<Blob | null>((resolve) => {
            out.toBlob((result) => resolve(result), "image/png");
          }),
      );

      if (!blob) {
        throw new Error(
          t("avatarExportError", {
            defaultValue: "Could not prepare avatar image for upload.",
          }),
        );
      }

      const ext = blob.type === "image/webp" ? "webp" : "png";
      const croppedFile = new File([blob], `avatar.${ext}`, {
        type: blob.type || "image/png",
      });
      await onConfirm(croppedFile);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : t("avatarExportError", {
              defaultValue: "Could not prepare avatar image for upload.",
            }),
      );
    } finally {
      setExporting(false);
    }
  }

  const busy = saving || exporting;
  const activeError = localError ?? error;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogContent size="wide" isDismissable={!busy}>
        <DialogHeader>
          <DialogTitle>
            {t("cropAvatarTitle", { defaultValue: "Crop avatar" })}
          </DialogTitle>
          <DialogDescription>
            {t("cropAvatarDescription", {
              defaultValue:
                "Drag or use arrow keys to position your photo, then adjust zoom before saving.",
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className={styles.layout}>
            <div className={styles.stageWrap}>
              <div
                className={styles.stage}
                role="application"
                tabIndex={0}
                aria-label={t("cropAvatarStage", {
                  defaultValue:
                    "Avatar crop area. Use arrow keys to reposition and plus or minus to zoom.",
                })}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onKeyDown={handleKeyDown}
              >
                <canvas
                  ref={canvasRef}
                  width={VIEWPORT_SIZE}
                  height={VIEWPORT_SIZE}
                  className={styles.stageCanvas}
                />
                <span className={styles.maskRing} aria-hidden />
              </div>
              <div className={styles.controls}>
                <div className={styles.zoomRow}>
                  <label htmlFor="avatar-crop-zoom">
                    {t("avatarZoom", { defaultValue: "Zoom" })}
                  </label>
                  <input
                    id="avatar-crop-zoom"
                    type="range"
                    min={AVATAR_MIN_ZOOM}
                    max={AVATAR_MAX_ZOOM}
                    step={0.05}
                    value={crop.zoom}
                    disabled={!natural || busy}
                    className={styles.zoomSlider}
                    onChange={(e) =>
                      updateCrop((prev) => ({
                        ...prev,
                        zoom: Number(e.target.value),
                      }))
                    }
                  />
                  <Button
                    type="button"
                    disabled={!natural || busy}
                    onClick={() => setCrop({ zoom: 1, offsetX: 0, offsetY: 0 })}
                  >
                    {t("reset", { defaultValue: "Reset" })}
                  </Button>
                </div>
                <p className={styles.hint}>
                  {t("cropAvatarHint", {
                    defaultValue:
                      "Exported as a 512×512 square image with metadata removed.",
                  })}
                </p>
              </div>
            </div>

            <div className={styles.previews}>
              <p className={styles.previewLabel}>
                {t("avatarPreview", { defaultValue: "Preview" })}
              </p>
              <div className={styles.previewSamples}>
                {previewUrl && (
                  <>
                    <img
                      src={previewUrl}
                      alt=""
                      className={`${styles.previewImg} ${styles.previewLg}`}
                    />
                    <img
                      src={previewUrl}
                      alt=""
                      className={`${styles.previewImg} ${styles.previewMd}`}
                    />
                    <img
                      src={previewUrl}
                      alt=""
                      className={`${styles.previewImg} ${styles.previewSm}`}
                    />
                  </>
                )}
              </div>
            </div>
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
              : t("saveAvatar", { defaultValue: "Save avatar" })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
