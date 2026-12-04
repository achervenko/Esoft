import type { StockPosition } from "../../shared/api/warehouse-stock-api";
import { WarehouseDocumentCards } from "../../shared/warehouse/WarehouseDocumentCards";
import { WarehouseItemIdentity } from "../../shared/warehouse/WarehouseItemIdentity";
import { WarehouseItemPhoto } from "../../shared/warehouse/WarehouseItemPhoto";
import { formatStockQuantity, storagePlacesLabel } from "./stock-page.utils";

export function WarehouseStockCards({
  rows,
  disabled,
  onOpen,
}: {
  rows: StockPosition[];
  disabled: boolean;
  onOpen: (row: StockPosition) => void;
}) {
  return (
    <WarehouseDocumentCards
      label="Остатки"
      items={rows}
      disabled={disabled}
      onOpen={(id) => {
        const row = rows.find((item) => item.id === id);
        if (row) onOpen(row);
      }}
      getClassName={() => "stock-position-card"}
      document={(row) => (
        <span className="stock-card-heading">
          {row.item.photo && <WarehouseItemPhoto item={row.item} />}
          <WarehouseItemIdentity
            name={row.item.name}
            article={row.item.article === row.item.name ? null : row.item.article}
          />
        </span>
      )}
      warehouse={(row) => (
        <>
          <span>{row.warehouse.name}</span>
          <span>
            {row.locationsCount <= 1
              ? (row.locationsPreview[0]?.location.name ??
                "Нет положительного остатка")
              : storagePlacesLabel(row.locationsCount)}
          </span>
          {!row.item.isActive && (
            <span>Номенклатура неактивна</span>
          )}
        </>
      )}
      metric={(row) => (
        <strong>
          {formatStockQuantity(row.quantity)} {row.item.unit}
        </strong>
      )}
    />
  );
}
