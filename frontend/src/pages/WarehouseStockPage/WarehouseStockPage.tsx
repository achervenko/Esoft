import { pendingStockPosition } from "./pending-stock-movement";
import { useState } from "react";
import { Boxes, Warehouse } from "lucide-react";
import { SearchToolbar } from "../../shared/ui/SearchToolbar";
import { Notice } from "../../shared/ui/Notice";
import { hasPermission } from "../../shared/lib/permissions";
import type { StockPosition } from "../../shared/api/warehouse-stock-api";
import { useWarehouseStock } from "./useWarehouseStock";
import { StockDistributionModal } from "./StockDistributionModal";
import { StockSurplusModal } from "./StockSurplusModal";
import { StockLocationsOverview } from "./StockLocationsOverview";
import "../../shared/ui/AdminPage.css";
import { StockFiltersModal } from "./StockFiltersModal";
import { StockItemsOverview } from "./StockItemsOverview";
import "./WarehouseStockPage.css";
import "../../shared/ui/Tabs.css";
export function WarehouseStockPage({
  userPermissions,
  actorId,
}: {
  userPermissions: readonly string[] | null;
  actorId?: string | null;
}) {
  const enabled = hasPermission(userPermissions, "warehouse.stock.read");
  const canAdjust = hasPermission(
    userPermissions,
    "warehouse.adjustments.manage",
  );
  const [surplusOpen, setSurplusOpen] = useState(false);
  const [surplusRevision, setSurplusRevision] = useState(0);
  const [byLocation, setByLocation] = useState(false);
  const canTransfer = hasPermission(
    userPermissions,
    "warehouse.transfers.manage",
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const page = useWarehouseStock(enabled && !byLocation);
  const [selected, setSelected] = useState<StockPosition | null>(() =>
    pendingStockPosition(actorId),
  );
  if (!enabled)
    return (
      <section className="admin-page">
        <Notice tone="error">Недостаточно прав для просмотра остатков.</Notice>
      </section>
    );
  const viewSwitch = (
    <div
      className="equipment-card-tabs stock-view-switch"
      role="group"
      aria-label="Разрез остатков"
    >
      <button
        type="button"
        className={!byLocation ? "active" : undefined}
        aria-pressed={!byLocation}
        aria-label="По номенклатуре"
        title="По номенклатуре"
        onClick={() => setByLocation(false)}
      >
        <Boxes size={20} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={byLocation ? "active" : undefined}
        aria-pressed={byLocation}
        aria-label="По местам хранения"
        title="По местам хранения"
        onClick={() => setByLocation(true)}
      >
        <Warehouse size={20} aria-hidden="true" />
      </button>
    </div>
  );
  return (
    <section className="admin-page warehouse-stock-page">
      <header className="admin-page-header">
        <h1>Остатки</h1>
        {viewSwitch}
      </header>
      <SearchToolbar
        value={page.search}
        onChange={page.setSearch}
        label="Поиск остатков по товару или месту хранения"
        inputProps={{ maxLength: 255 }}
        onCreate={canAdjust ? () => setSurplusOpen(true) : undefined}
        createAriaLabel="Добавить остаток"
        filters={{
          label: "Настройки поиска остатков",
          count:
            Number(!!page.warehouseId) +
            (byLocation
              ? 0
              : Number(!!page.locationId) +
                Number(page.quantityState !== "POSITIVE")),
          expanded: filtersOpen,
          onOpen: () => setFiltersOpen(true),
        }}
      />
      {filtersOpen && (
        <StockFiltersModal
          page={page}
          byLocation={byLocation}
          onClose={() => setFiltersOpen(false)}
        />
      )}
      {byLocation ? (
        <StockLocationsOverview
          filtersOpen={filtersOpen}
          search={page.settledSearch}
          warehouseId={page.warehouseId}
          surplusRevision={surplusRevision}
          actorId={actorId}
          canTransfer={canTransfer}
          canAdjust={canAdjust}
          canMoveReservations={hasPermission(
            userPermissions,
            "warehouse.reservations.manage",
          )}
        />
      ) : (
        <>
          <StockItemsOverview page={page} onOpen={setSelected} />
          {selected && (
            <StockDistributionModal
              key={JSON.stringify([actorId, selected.id])}
              actorId={actorId}
              position={selected}
              canTransfer={canTransfer}
              canMoveReservations={hasPermission(
                userPermissions,
                "warehouse.reservations.manage",
              )}
              canAdjust={canAdjust}
              onClose={() => setSelected(null)}
              onChanged={page.refresh}
            />
          )}
        </>
      )}
      {canAdjust && surplusOpen && (
        <StockSurplusModal
          key={actorId}
          actorId={actorId}
          onClose={() => setSurplusOpen(false)}
          onSaved={() => {
            setSurplusOpen(false);
            if (byLocation) setSurplusRevision((revision) => revision + 1);
            else page.refresh();
          }}
        />
      )}
    </section>
  );
}
