import { useState } from "react";
import { ChevronRight, Warehouse } from "lucide-react";
import { WarehouseDocumentCards } from "../../shared/warehouse/WarehouseDocumentCards";
import { WarehouseDocumentLayout } from "../../shared/warehouse/WarehouseDocumentLayout";
import {
  warehouseStockApi,
  type StockLocation,
} from "../../shared/api/warehouse-stock-api";
import { useIncrementalList } from "../../shared/lib/useIncrementalList";
import { DataTable } from "../../shared/ui/DataTable";
import { ListLoadMore } from "../../shared/ui/ListLoadMore";
import { Notice } from "../../shared/ui/Notice";
import {
  StockLocationModal,
  type StockLocationPermissions,
} from "./StockLocationModal";
import "./StockLocationsOverview.css";

export function StockLocationsOverview({
  filtersOpen,
  search,
  warehouseId,
  surplusRevision,
  ...permissions
}: StockLocationPermissions & {
  filtersOpen: boolean;
  search: string;
  warehouseId: string;
  surplusRevision: number;
}) {
  const [selected, setSelected] = useState<StockLocation>();
  const [revision, setRevision] = useState(0);
  const list = useIncrementalList({
    enabled: true,
    queryKey: JSON.stringify([search, warehouseId, revision, surplusRevision]),
    getKey: (location: StockLocation) => location.id,
    loadPage: (offset, signal) =>
      warehouseStockApi.locationsOverview(
        new URLSearchParams({
          search: search,
          page: String(offset / 50 + 1),
          limit: "50",
          ...(warehouseId ? { warehouseId } : {}),
        }),
        signal,
      ),
  });
  const groups = new Map<string, StockLocation[]>();
  for (const location of list.data?.items ?? []) {
    const group = groups.get(location.warehouse.id);
    if (group) group.push(location);
    else groups.set(location.warehouse.id, [location]);
  }
  const openButton = (location: StockLocation) => (
    <button
      type="button"
      className="stock-location-open"
      aria-label="Открыть остатки"
      onClick={(event) => {
        event.stopPropagation();
        setSelected(location);
      }}
    >
      <ChevronRight size={20} strokeWidth={1.5} aria-hidden="true" />
    </button>
  );

  return (
    <>
      <section
        className="stock-results stock-location-results"
        aria-label="Остатки по местам хранения"
        aria-busy={list.loading}
      >
        {list.loading && !list.data && (
          <p role="status">Загрузка мест хранения…</p>
        )}
        {list.error && !list.data && (
          <Notice tone="error">
            {list.error}
            <button type="button" onClick={list.retry}>
              Повторить загрузку мест хранения
            </button>
          </Notice>
        )}
        {list.data && !groups.size && <p>Места хранения не найдены.</p>}
        {Array.from(groups, ([id, locations]) => (
          <section className="stock-location-group" key={id}>
            <h2>
              <Warehouse size={18} aria-hidden="true" />
              <span>{locations[0].warehouse.name}</span>
            </h2>
            <WarehouseDocumentLayout
              minTableWidth={440}
              cards={
                <WarehouseDocumentCards
                  label={`Места хранения: ${locations[0].warehouse.name}`}
                  items={locations}
                  onOpen={(id) =>
                    setSelected(
                      locations.find((location) => location.id === id),
                    )
                  }
                  getClassName={() => undefined}
                  document={(location) => (
                    <strong className="stock-card-title">
                      {location.name}
                    </strong>
                  )}
                  warehouse={(location) => (
                    <>
                      {location.purpose === "ASSEMBLY" && (
                        <span>Зона сборки</span>
                      )}
                      {!location.isActive && (
                        <small className="receipt-hint">Место неактивно</small>
                      )}
                    </>
                  )}
                  metricLabel="Позиций"
                  metric={(location) => (
                    <strong>{location.itemsCount || "Пусто"}</strong>
                  )}
                />
              }
              table={
                <DataTable
                  rows={locations}
                  getRowKey={(location) => location.id}
                  defaultSort={{ key: "location", direction: "asc" }}
                  serverSorted
                  onRowClick={setSelected}
                  columns={[
                    {
                      key: "location",
                      label: "Место хранения",
                      isSortable: false,
                      render: (location) => (
                        <>
                          <strong>{location.name}</strong>
                          {location.purpose === "ASSEMBLY" && (
                            <small className="stock-inactive">
                              Зона сборки
                            </small>
                          )}
                          {!location.isActive && (
                            <small className="stock-inactive">
                              Место неактивно
                            </small>
                          )}
                        </>
                      ),
                    },
                    {
                      key: "count",
                      label: "Позиций",
                      isSortable: false,
                      render: (location) => location.itemsCount || "Пусто",
                    },
                    {
                      key: "open",
                      label: "",
                      className: "stock-location-open-cell",
                      isSortable: false,
                      render: openButton,
                    },
                  ]}
                />
              }
            />
          </section>
        ))}
        <ListLoadMore list={list} disabled={!!selected || filtersOpen} />
      </section>
      {selected && (
        <StockLocationModal
          key={selected.id}
          location={selected}
          {...permissions}
          onClose={() => setSelected(undefined)}
          onChanged={() => setRevision((value) => value + 1)}
        />
      )}
    </>
  );
}
