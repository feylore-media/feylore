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
          <Button
            type="button"
            size="sm"
            onClick={() =>
              setScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))))
            }
          >
            {t("world.zoomOut")}
          </Button>
          <Tag>{Math.round(scale * 100)}%</Tag>
          <Button
            type="button"
            size="sm"
            onClick={() =>
              setScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))))
            }
          >
            {t("world.zoomIn")}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setScale(1);
              setOffset({ x: 0, y: 0 });
            }}
          >
            {t("world.resetZoom")}
          </Button>
          <Button type="button" variant="primary" size="sm" onClick={onClose}>
            {t("world.closeViewer")}
          </Button>
        </div>
      </div>

      <div
        className={styles.mapViewerCanvas}
        onWheel={(event) => {
          event.preventDefault();
          const delta = event.deltaY < 0 ? 0.2 : -0.2;
          setScale((s) =>
            Math.max(0.5, Math.min(4, Number((s + delta).toFixed(2)))),
          );
        }}
        onPointerDown={(event) => {
          setDragging(true);
          dragOrigin.current = {
            x: event.clientX - offset.x,
            y: event.clientY - offset.y,
          };
        }}
        onPointerMove={(event) => {
          if (!dragging) return;
          setOffset({
            x: event.clientX - dragOrigin.current.x,
            y: event.clientY - dragOrigin.current.y,
          });
        }}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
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
