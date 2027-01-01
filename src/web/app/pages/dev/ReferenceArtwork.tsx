import type { CSSProperties } from "react";
import { NavIcon } from "../../../components/icons/NavIcon";
import type { ReferenceMediaItem } from "./reference-fixtures";

/**
 * Renders heterogeneous cover artwork: real illustrated/photographic fixtures,
 * high-contrast typographic jackets (including bright ivory paper), and an
 * explicit missing-artwork fallback state.
 */
export function ReferenceArtwork({
  item,
  className = "",
  style,
}: {
  item: ReferenceMediaItem;
  className?: string;
  style?: CSSProperties;
}) {
  if (item.artwork.kind === "image") {
    return (
      <img
        src={item.artwork.src}
        alt={`${item.title} cover`}
        className={className}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          objectFit: "cover",
          ...style,
        }}
        loading="eager"
      />
    );
  }

  if (item.artwork.kind === "typographic") {
    const { bg, ink, accent, publisher } = item.artwork;
    return (
      <div
        role="img"
        aria-label={`${item.title} cover`}
        className={className}
        style={{
          containerType: "inline-size",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          width: "100%",
          height: "100%",
          padding: "11%",
          background: bg,
          color: ink,
          boxSizing: "border-box",
          overflow: "hidden",
          ...style,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: "clamp(0.32rem, 6.2cqi, 0.56rem)",
            letterSpacing: "0.12em",
            opacity: 0.72,
            fontFamily: "var(--font-ui)",
            fontWeight: 600,
            whiteSpace: "nowrap",
            overflow: "hidden",
          }}
        >
          <span>{publisher}</span>
          <span
            style={{
              width: "14%",
              height: "2px",
              background: accent,
              display: "inline-block",
              flexShrink: 0,
            }}
          />
        </div>
        <div style={{ display: "grid", gap: "0.35rem" }}>
          <div
            style={{
              width: "28%",
              height: "2px",
              background: accent,
            }}
          />
          <div
            style={{
              fontFamily: "var(--font-display)",
              fontSize: "clamp(0.45rem, 11cqi, 0.96rem)",
              lineHeight: 1.2,
              fontWeight: 400,
            }}
          >
            {item.title}
          </div>
        </div>
        <div
          style={{
            fontSize: "clamp(0.32rem, 6.5cqi, 0.62rem)",
            letterSpacing: "0.05em",
            textTransform: "uppercase",
            opacity: 0.78,
            fontFamily: "var(--font-ui)",
            fontWeight: 500,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {item.creator}
        </div>
      </div>
    );
  }

  // Explicit missing-artwork fallback — preserves work identity without broken visuals
  return (
    <div
      role="img"
      aria-label={`${item.title} missing cover fallback`}
      className={className}
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: "12%",
        background:
          "linear-gradient(155deg, var(--color-surface-raised), var(--color-surface-recessed))",
        color: "var(--color-text)",
        boxSizing: "border-box",
        ...style,
      }}
    >
      <div style={{ color: "var(--color-text-muted)" }}>
        <NavIcon name={item.navIcon} />
      </div>
      <div style={{ display: "grid", gap: "0.25rem" }}>
        <div
          style={{
            fontFamily: "var(--font-display)",
            fontSize: "0.82rem",
            lineHeight: 1.25,
          }}
        >
          {item.title}
        </div>
        <div
          style={{
            fontSize: "0.68rem",
            color: "var(--color-text-muted)",
          }}
        >
          {item.creator}
        </div>
      </div>
      <div
        style={{
          fontSize: "0.625rem",
          color: "var(--color-text-muted)",
          opacity: 0.8,
        }}
      >
        No cover artwork
      </div>
    </div>
  );
}
