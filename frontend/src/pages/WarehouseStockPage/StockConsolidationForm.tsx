import { WarehouseProductSummary } from "../../shared/warehouse/WarehouseProductSummary";
import { SelectField } from "../../shared/ui/SelectField";
import { Notice } from "../../shared/ui/Notice";
import { AppTable } from "../../shared/ui/AppTable";
import { formatStockQuantity } from "./stock-page.utils";
import { useStockConsolidation } from "./useStockConsolidation";
import "./StockConsolidationForm.css";

export function StockConsolidationForm({
  onClose,
  ...options
}: Parameters<typeof useStockConsolidation>[0] & { onClose: () => void }) {
  const {
    data,
    moves,
    displayTotal,
    requiresReservationPermission,
    choices,
    locationId,
    setLocation,
    warehouseId,
    setWarehouse,
    saving,
    pending,
    error,
    needsRefresh,
    canSubmit,
    submit,
    retryRefresh,
  } = useStockConsolidation(options);
  return (
    <form
      className="admin-form stock-consolidation-form"
      onSubmit={(event) => void submit(event)}
    >
      <WarehouseProductSummary
        item={data.item}
        quantity={data.totalQuantity}
        quantityLabel="Общий остаток"
      />
      <p>Выберите склад и место назначения.</p>
      <section
        className="stock-transfer-section"
        aria-label="Откуда перемещается товар"
      >
        <h3>Откуда</h3>
        <AppTable incremental={false}>
          <thead>
            <tr>
              <th>Место хранения</th>
              <th className="stock-distribution-quantity">Количество</th>
            </tr>
          </thead>
          <tbody>
            {moves.map((move) => {
              const balance = data.locations.find(
                (b) => b.location.id === move.fromLocationId,
              );
              return (
                <tr key={move.fromLocationId}>
                  <td>
                    {balance?.location.name ?? `Место №${move.fromLocationId}`}
                  </td>
                  <td className="stock-distribution-quantity">
                    {formatStockQuantity(move.quantity)} {data.item.unit}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </AppTable>
        {!moves.length && <p>Всё уже находится в выбранном месте.</p>}
      </section>
      <fieldset
        className="stock-transfer-section"
        disabled={saving || !!pending}
      >
        <SelectField
          label="Склад назначения"
          value={warehouseId}
          onChange={(id) => {
            setWarehouse(id);
            setLocation("");
          }}
          searchable
          options={choices.warehouses.map((w) => ({
            value: w.id,
            label: w.name,
          }))}
          disabled={choices.loading}
        />
        <SelectField
          label="Место назначения"
          value={locationId}
          onChange={setLocation}
          searchable
          required
          options={choices.locations
            .filter((l) => l.purpose !== "ASSEMBLY")
            .map((l) => ({
              value: l.id,
              label: l.name,
            }))}
          disabled={choices.loading}
        />
      </fieldset>
      {locationId && (
        <p>
          Будет перемещено:{" "}
          <strong>
            {formatStockQuantity(displayTotal)} {data.item.unit}
          </strong>
        </p>
      )}
      {choices.error && (
        <Notice tone="error">
          {choices.error}
          <button type="button" onClick={choices.retry}>
            Повторить загрузку
          </button>
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {!pending && locationId && requiresReservationPermission && (
        <Notice tone="error">
          Для перемещения резервов нужны дополнительные права.
        </Notice>
      )}
      {pending && !saving && (
        <Notice>
          Результат пока не подтверждён. Повторите запрос: уже проведённое
          перемещение не выполнится второй раз.
        </Notice>
      )}
      <div className="admin-form-actions">
        <button
          type="button"
          className="admin-secondary-button"
          disabled={saving || !!pending}
          onClick={onClose}
        >
          Отмена
        </button>
        <button
          type="submit"
          className="admin-primary-button"
          disabled={!canSubmit}
        >
          {saving
            ? "Перемещение…"
            : pending
              ? "Повторить перемещение"
              : "Переместить всё"}
        </button>
      </div>
      {needsRefresh && (
        <button
          type="button"
          className="admin-secondary-button"
          disabled={saving}
          onClick={retryRefresh}
        >
          Обновить остатки
        </button>
      )}
    </form>
  );
}
