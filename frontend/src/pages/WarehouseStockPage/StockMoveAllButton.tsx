import { Forklift } from "lucide-react";
import "./StockConsolidationForm.css";

export function StockMoveAllButton({
  disabled,
  onClick,
}: {
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="admin-secondary-button stock-transfer-icon-button stock-consolidation-button"
      aria-label="Переместить всё"
      title="Переместить всё"
      disabled={disabled}
      onClick={onClick}
    >
      <span className="stock-consolidation-icons" aria-hidden="true">
        <Forklift size={20} />
        <Forklift size={20} />
      </span>
    </button>
  );
}
