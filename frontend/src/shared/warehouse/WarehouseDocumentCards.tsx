import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useWindowedGrid } from "../lib/useWindowedGrid";

type Props<Row> = {
  label: string;
  metricLabel: string;
  warehouse: (row: Row) => ReactNode;
  items: Row[];
  onOpen?: (id: string) => void;
  getClassName: (row: Row) => string | undefined;
  document: (row: Row) => ReactNode;
  metric: (row: Row) => ReactNode;
  received: (row: Row) => ReactNode;
};
export function WarehouseDocumentCards<Row extends { id: string }>({
  label,
  metricLabel,
  warehouse,
  items,
  onOpen,
  getClassName,
  document,
  metric,
  received,
}: Props<Row>) {
  const window = useWindowedGrid(items.length);
  return (
    <div
      className="receipt-cards"
      ref={window.gridRef}
      role="list"
      aria-label={label}
    >
      {window.before > 0 && (
        <div aria-hidden="true" style={{ height: window.before }} />
      )}
      {items.slice(window.start, window.end).map((row, index) => {
        const content = (
          <>
            {document(row)}
            {onOpen && <ChevronRight size={20} aria-hidden="true" />}
            <span className="receipt-card-warehouse">{warehouse(row)}</span>
            <span className="receipt-card-metric">
              <span className="receipt-card-caption">{metricLabel}</span>
              {metric(row)}
            </span>
            <span className="receipt-card-received">
              <span>Получен</span>
              {received(row)}
            </span>
          </>
        );
        return (
          <article
            key={row.id}
            role="listitem"
            data-grid-index={window.start + index}
            className={`receipt-card ${getClassName(row) ?? ""}`}
          >
            {onOpen ? (
              <button
                type="button"
                className="receipt-card-open"
                onClick={() => onOpen(row.id)}
              >
                {content}
              </button>
            ) : (
              <div className="receipt-card-open receipt-card-static">
                {content}
              </div>
            )}
          </article>
        );
      })}
      {window.after > 0 && (
        <div aria-hidden="true" style={{ height: window.after }} />
      )}
    </div>
  );
}
