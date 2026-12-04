import { WarehouseProductSummary } from "../../shared/warehouse/WarehouseProductSummary";
import { AdminModal } from "../../shared/ui/AdminModal";
import { Notice } from "../../shared/ui/Notice";
import type { StockDistribution } from "../../shared/api/warehouse-stock-api";
import { StockTransferPreview } from "./StockTransferPreview";
import { StockTransferFields } from "./StockTransferFields";
import { useStockTransferForm } from "./useStockTransferForm";
import "./StockTransferForm.css";

export function StockTransferForm({
  actorId,
  data,
  source,
  onClose,
  onSaved,
  embedded = false,
  canMoveReservations = false,
  reservationId,
  onSavingChange,
}: {
  actorId?: string | null;
  data: StockDistribution;
  source: StockDistribution["locations"][number];
  onClose: () => void;
  onSaved: () => void;
  embedded?: boolean;
  canMoveReservations?: boolean;
  reservationId?: string;
  onSavingChange?: (saving: boolean) => void;
}) {
  const state = useStockTransferForm({
    actorId,
    data,
    source,
    canMoveReservations,
    reservationId,
    onSaved,
    onSavingChange,
  });
  const {
    submit,
    saving,
    error,
    pending,
    locked,
    choices,
    locationId,
    warehouseId,
    amount,
    valid,
  } = state;
  const form = (
    <form className="admin-form" onSubmit={(e) => void submit(e)}>
      <WarehouseProductSummary
        item={data.item}
        quantity={data.totalQuantity}
        quantityLabel="Общий остаток"
      />
      <StockTransferFields data={data} source={source} form={state} />
      <StockTransferPreview
        data={data}
        source={source}
        destination={
          locationId
            ? {
                warehouse:
                  choices.warehouses.find((w) => w.id === warehouseId)?.name ??
                  "",
                location:
                  choices.locations.find((l) => l.id === locationId)?.name ??
                  "",
              }
            : undefined
        }
        amount={amount}
        valid={valid}
      />
      {error && <Notice tone="error">{error}</Notice>}
      {pending && !saving && (
        <Notice>
          Результат пока не подтверждён. Повторите запрос: уже проведённое
          перемещение не выполнится второй раз.
        </Notice>
      )}
      <div className="admin-form-actions">
        <button
          className="admin-secondary-button"
          type="button"
          disabled={locked}
          onClick={onClose}
        >
          Отмена
        </button>
        <button
          className="admin-primary-button"
          type="submit"
          disabled={
            saving ||
            (!pending && (!valid || choices.loading || !!choices.error))
          }
        >
          {saving
            ? "Перемещение…"
            : pending
              ? "Повторить перемещение"
              : "Переместить"}
        </button>
      </div>
    </form>
  );
  return embedded ? (
    form
  ) : (
    <AdminModal
      title="Переместить остаток"
      className="stock-transfer-modal"
      onClose={onClose}
      isCloseDisabled={locked}
    >
      {form}
    </AdminModal>
  );
}
