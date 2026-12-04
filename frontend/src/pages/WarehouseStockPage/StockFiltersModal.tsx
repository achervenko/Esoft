import { AdminModal } from "../../shared/ui/AdminModal";
import { Notice } from "../../shared/ui/Notice";
import { SelectField } from "../../shared/ui/SelectField";
import { useStorageChoices } from "../../shared/warehouse/useStorageChoices";
import type { useWarehouseStock } from "./useWarehouseStock";

export function StockFiltersModal({
  page,
  byLocation,
  onClose,
}: {
  page: Pick<
    ReturnType<typeof useWarehouseStock>,
    | "search"
    | "warehouseId"
    | "setWarehouse"
    | "locationId"
    | "setLocationId"
    | "quantityState"
    | "setQuantityState"
    | "reset"
  >;
  byLocation: boolean;
  onClose: () => void;
}) {
  const choices = useStorageChoices(true, page.warehouseId, false, !byLocation);
  const filtered = !!(
    page.search ||
    page.warehouseId ||
    page.locationId ||
    page.quantityState !== "POSITIVE"
  );
  return (
    <AdminModal title="Настройки поиска" onClose={onClose}>
      <div className="admin-form">
        <SelectField
          label="Склад"
          value={page.warehouseId}
          onChange={page.setWarehouse}
          searchable
          options={[
            { value: "", label: "Все склады" },
            ...choices.warehouses.map((w) => ({
              value: w.id,
              label: w.name + (!w.isActive ? " (неактивен)" : ""),
            })),
          ]}
          disabled={choices.loading}
        />
        {!byLocation && (
          <>
            <SelectField
              label="Место хранения"
              value={page.locationId}
              onChange={page.setLocationId}
              searchable
              options={[
                { value: "", label: "Все места хранения" },
                ...choices.locations.map((l) => ({
                  value: l.id,
                  label:
                    l.name +
                    (!page.warehouseId ? ` — ${l.warehouse.name}` : "") +
                    (!l.isActive ? " (неактивно)" : ""),
                })),
              ]}
              disabled={choices.loading}
            />
            <SelectField
              label="Наличие"
              value={page.quantityState}
              onChange={page.setQuantityState}
              options={[
                { value: "POSITIVE", label: "В наличии или в резерве" },
                { value: "ZERO", label: "Только нулевые" },
                { value: "ALL", label: "Все остатки" },
              ]}
            />
          </>
        )}
        {choices.error && (
          <Notice tone="error">
            Не удалось загрузить фильтры: {choices.error}
            <button type="button" onClick={choices.retry}>
              Повторить загрузку фильтров
            </button>
          </Notice>
        )}
        <div className="admin-form-actions">
          <button
            type="button"
            className="admin-secondary-button"
            disabled={!filtered}
            onClick={page.reset}
          >
            Сбросить фильтры
          </button>
          <button
            type="button"
            className="admin-primary-button"
            onClick={onClose}
          >
            Готово
          </button>
        </div>
      </div>
    </AdminModal>
  );
}
