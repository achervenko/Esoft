import { formatStockQuantity } from "../../shared/lib/warehouse-quantity";
import { Undo2 } from "lucide-react";
import { allocationLocation, type Allocation } from "./useIssueSheetReturn";
export function IssueSheetAllocations({
  allocations,
  previousAllocations,
  unit,
  disabled,
  onReturn,
}: {
  allocations: Allocation[];
  previousAllocations?: ReadonlySet<string>;
  unit: string;
  disabled: boolean;
  onReturn: (allocation: Allocation) => void;
}) {
  return (
    <section className="issue-sheet-collected" aria-label="Собрано">
      <h2>Собрано</h2>
      <ul className="receipt-placement-locations">
        {allocations.map((allocation) => {
          const { name, label } = allocationLocation(allocation);
          return (
            <li
              key={allocation.id}
              className="issue-sheet-allocation"
              data-entering={
                previousAllocations
                  ? !previousAllocations.has(allocation.id)
                  : undefined
              }
            >
              <div>
                <div className="receipt-placement-location">
                  <span className="issue-sheet-allocation-name">
                    <span>{name}</span>
                    <small className="warehouse-item-identity-article">
                      {label}
                    </small>
                  </span>
                  <strong className="issue-sheet-allocation-quantity">
                    {formatStockQuantity(allocation.quantity)} {unit}
                  </strong>
                  <button
                    type="button"
                    className="admin-secondary-button admin-icon-button"
                    aria-label={`Вернуть на полку: ${allocation.fromLocationName}`}
                    title="Вернуть на полку"
                    disabled={disabled}
                    onClick={() => onReturn(allocation)}
                  >
                    <Undo2 size={18} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
