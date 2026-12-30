import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { UniverseMapPublic } from "@shared/universes";
import { Button } from "../primitives";
import { Tag } from "../ui";
import styles from "./universes.module.css";

interface MapViewerModalProps {
  map: UniverseMapPublic | null;
  onClose: () => void;
}

export function MapViewerModal({ map, onClose }: MapViewerModalProps) {
  const { t } = useTranslation("universes");
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef({ x: 0, y: 0 });
  const activePointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchStartDist = useRef<number | null>(null);
  const pinchStartScale = useRef(1);

  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, [map?.id]);

  useEffect(() => {
    if (!map) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "+" || event.key === "=") {
        setScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))));
      }
      if (event.key === "-") {
        setScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))));
      }
      if (event.key === "0") {
        setScale(1);
        setOffset({ x: 0, y: 0 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [map, onClose]);

  if (!map) return null;

  return (
    <div
      className={styles.mapViewerBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label={map.name}
    >
      <div className={styles.mapViewerToolbar}>
        <div>
          <strong>{map.name}</strong>
          <div className={styles.heroMetaRow}>
            <Tag>{map.mapType.replace("_", " ")}</Tag>
            {map.region && <Tag>{map.region}</Tag>}
            {map.continuity && <Tag>{map.continuity}</Tag>}
            {map.attribution && (
              <span className={styles.workMeta}>{map.attribution}</span>
            )}
            {map.sourceUrl && (
              <a
                href={map.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.workMeta}
              >
                Source
              </a>
            )}
          </div>
        </div>
        <div className={styles.heroActions}>
          <button
            type="button"
            className={styles.zoomBadgeButton}
            title={t("world.resetZoom")}
            aria-label={`${Math.round(scale * 100)}% — ${t("world.resetZoom")}`}
            onClick={() => {
              setScale(1);
              setOffset({ x: 0, y: 0 });
            }}
          >
            {Math.round(scale * 100)}%
          </button>
          <Button
            type="button"
            size="sm"
            aria-label={t("world.closeViewer")}
            title={t("world.closeViewer")}
            onClick={onClose}
          >
            {t("world.closeViewer")}
          </Button>
        </div>
      </div>

      <div
        className={styles.mapViewerCanvas}
        onDoubleClick={() => {
          setScale(1);
          setOffset({ x: 0, y: 0 });
        }}
        onWheel={(event) => {
          event.preventDefault();
          const delta = event.deltaY < 0 ? 0.2 : -0.2;
          setScale((s) =>
            Math.max(0.5, Math.min(4, Number((s + delta).toFixed(2)))),
          );
        }}
        onPointerDown={(event) => {
          activePointers.current.set(event.pointerId, {
            x: event.clientX,
            y: event.clientY,
          });
          if (activePointers.current.size === 2) {
            const pts = [...activePointers.current.values()];
            pinchStartDist.current = Math.hypot(
              pts[1]!.x - pts[0]!.x,
              pts[1]!.y - pts[0]!.y,
            );
            pinchStartScale.current = scale;
            setDragging(false);
          } else {
            setDragging(true);
            dragOrigin.current = {
              x: event.clientX - offset.x,
              y: event.clientY - offset.y,
            };
          }
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (activePointers.current.has(event.pointerId)) {
            activePointers.current.set(event.pointerId, {
              x: event.clientX,
              y: event.clientY,
            });
          }
          if (
            activePointers.current.size === 2 &&
            pinchStartDist.current &&
            pinchStartDist.current > 0
          ) {
            const pts = [...activePointers.current.values()];
            const dist = Math.hypot(
              pts[1]!.x - pts[0]!.x,
              pts[1]!.y - pts[0]!.y,
            );
            const next =
              pinchStartScale.current * (dist / pinchStartDist.current);
            setScale(Math.max(0.5, Math.min(4, Number(next.toFixed(2)))));
            return;
          }
          if (!dragging) return;
          setOffset({
            x: event.clientX - dragOrigin.current.x,
            y: event.clientY - dragOrigin.current.y,
          });
        }}
        onPointerUp={(event) => {
          activePointers.current.delete(event.pointerId);
          if (activePointers.current.size < 2) {
            pinchStartDist.current = null;
          }
          setDragging(false);
        }}
        onPointerCancel={(event) => {
          activePointers.current.delete(event.pointerId);
          pinchStartDist.current = null;
          setDragging(false);
        }}
      >
        {map.fileId ? (
          <img
            src={`/api/v1/universes/assets/${map.fileId}`}
            alt={map.name}
            className={styles.mapViewerImg}
            style={{
              transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
            }}
          />
        ) : (
          <p className={styles.workMeta}>No map image uploaded yet.</p>
        )}
      </div>

      {map.description && (
        <div className={styles.mapViewerToolbar}>
          <p style={{ margin: 0 }}>{map.description}</p>
        </div>
      )}
    </div>
  );
}
