import { InfoTooltip } from "./InfoTooltip";
import "./StatusBadge.css";

export function StatusBadge({
  label,
  tone,
  info,
}: {
  label: string;
  tone: "good" | "warning" | "danger";
  info?: { label: string; reasons: readonly string[] };
}) {
  return (
    <span
      className={`status-badge status-badge--${tone}${info ? " status-badge--with-info info-tooltip-tone-inherit" : ""}`}
    >
      {label}
      {info && <InfoTooltip label={info.label} reasons={info.reasons} />}
    </span>
  );
}
