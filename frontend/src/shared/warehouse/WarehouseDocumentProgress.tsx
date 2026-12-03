import { formatStockQuantity } from "../lib/warehouse-quantity";
import { warehouseQuantityPercent } from "./warehouse-document-progress";

export function WarehouseDocumentProgress({
  quantity,
  total,
  completed,
  label,
}: {
  quantity: string;
  total: string;
  completed: boolean;
  label: string;
}) {
  const percent = warehouseQuantityPercent(quantity, total);
  return (
    <div
      className={
        completed
          ? "receipt-progress receipt-progress-placed"
          : "receipt-progress"
      }
    >
      <div className="receipt-progress-caption">
        <span>
          {formatStockQuantity(quantity)} из {formatStockQuantity(total)}
        </span>
        <small className="receipt-hint">
          {String(percent).replace(".", ",")}%
        </small>
      </div>
      <div
        className="receipt-progress-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
