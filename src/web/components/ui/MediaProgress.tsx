/** Progress remains user-specific; this component only presents a normalized fraction. */
export function MediaProgress({
  fraction,
  label,
  className,
  fillClassName,
}: {
  fraction: number;
  label: string;
  className: string;
  fillClassName: string;
}) {
  const percent = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  return (
    <div
      className={className}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <div className={fillClassName} style={{ width: `${percent}%` }} />
    </div>
  );
}
