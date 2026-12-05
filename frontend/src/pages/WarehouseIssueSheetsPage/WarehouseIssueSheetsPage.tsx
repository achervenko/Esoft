import { useEffect, useState } from "react";
import { getApiErrorMessage } from "../../shared/api/api-error";
import { getHashRouteParam } from "../../shared/lib/hash-navigation";
import { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";
import type { Warehouse } from "../../shared/api/warehouses-api";
import { listAllWarehouses } from "../../shared/warehouse/list-warehouses";
import { hasPermission } from "../../shared/lib/permissions";
import { useIncrementalList } from "../../shared/lib/useIncrementalList";
import { AdminModal } from "../../shared/ui/AdminModal";
import { ListLoadMore } from "../../shared/ui/ListLoadMore";
import { LoadingIndicator } from "../../shared/ui/LoadingIndicator";
import { Notice } from "../../shared/ui/Notice";
import { SearchToolbar } from "../../shared/ui/SearchToolbar";
import { SelectField } from "../../shared/ui/SelectField";
import { TextField } from "../../shared/ui/TextField";
import { IssueSheetListTable } from "./IssueSheetListTable";
import { IssueSheetDetails } from "./IssueSheetDetails";
import { defaultSort, issueSheetStatus } from "./issue-sheet-list-model";
import "../../shared/ui/AdminPage.css";

export function WarehouseIssueSheetsPage({
  userPermissions,
  sheetId,
  actorId,
}: {
  userPermissions: readonly string[] | null;
  sheetId?: string;
  actorId?: string | null;
}) {
  if (!hasPermission(userPermissions, "warehouse.issue-sheets.manage"))
    return (
      <section className="admin-page">
        <Notice tone="error">
          Недостаточно прав для просмотра листов сборки.
        </Notice>
      </section>
    );
  const canReadWarehouses = hasPermission(
    userPermissions,
    "warehouse.storage-locations.read",
  );
  return sheetId ? (
    <IssueSheetDetails
      key={sheetId}
      id={sheetId}
      actorId={actorId}
      canReadWarehouses={canReadWarehouses}
      canReadCatalog={hasPermission(
        userPermissions,
        "warehouse.catalog.manage",
      )}
    />
  ) : (
    <IssueSheetList canReadWarehouses={canReadWarehouses} />
  );
}

function IssueSheetList({ canReadWarehouses }: { canReadWarehouses: boolean }) {
  const [sort, setSort] = useState(defaultSort);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [states, setStates] = useState<string[]>([
    "DRAFT",
    "READY",
    "IN_PROGRESS",
  ]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [filters, setFilters] = useState(false);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseError, setWarehouseError] = useState<string | null>(null);
  const [revision, retryWarehouses] = useState(0);
  const invalidPeriod = !!(from && to && from > to);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (!canReadWarehouses) return;
    const controller = new AbortController();
    setWarehouseError(null);
    void listAllWarehouses(false, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setWarehouses(items);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setWarehouseError(getApiErrorMessage(error));
      });
    return () => controller.abort();
  }, [canReadWarehouses, revision]);

  const query = useIncrementalList({
    enabled: !invalidPeriod,
    queryKey: JSON.stringify([debounced, warehouseId, states, from, to, sort]),
    getKey: (
      row: Awaited<ReturnType<typeof issueSheetsApi.list>>["items"][number],
    ) => row.id,
    loadPage: (offset, signal) => {
      const params = new URLSearchParams({
        page: String(offset / 50 + 1),
        limit: "50",
        sortBy: sort.key,
        sortOrder: sort.direction,
      });
      if (debounced) params.set("search", debounced);
      if (warehouseId) params.set("warehouseId", warehouseId);
      if (states.length) params.set("statuses", states.join(","));
      if (from) params.set("createdFrom", `${from}T00:00:00+03:00`);
      if (to) params.set("createdTo", `${to}T23:59:59.999+03:00`);
      return issueSheetsApi.list(params, signal);
    },
  });
  return (
    <section className="admin-page warehouse-receipts-page">
      <header className="admin-page-header">
        <h1>Листы сборки</h1>
      </header>
      {getHashRouteParam(window.location.hash, "conflictBusy") === "1" && (
        <Notice>Другой кладовщик разбирает конфликт этого листа.</Notice>
      )}
      <SearchToolbar
        value={search}
        onChange={setSearch}
        label="Поиск по номеру документа"
        filters={{
          label: "Фильтры листов сборки",
          count: [warehouseId, states.length, from || to].filter(Boolean)
            .length,
          onOpen: () => setFilters(true),
          expanded: filters,
        }}
      />
      <LoadingIndicator loading={query.loading && !query.data} />
      {query.error && !query.data && (
        <Notice tone="error">
          {query.error}
          <button className="admin-secondary-button" onClick={query.retry}>
            Повторить
          </button>
        </Notice>
      )}
      {warehouseError && (
        <Notice tone="error">
          {warehouseError}
          <button
            className="admin-secondary-button"
            onClick={() => retryWarehouses((value) => value + 1)}
          >
            Повторить
          </button>
        </Notice>
      )}
      {query.data && (
        <>
          <section className="admin-card receipt-table receipt-list-table">
            <IssueSheetListTable
              items={query.data.items}
              warehouses={new Map(warehouses.map(({ id, name }) => [id, name]))}
              sort={sort}
              onSortChange={setSort}
            />
            {!query.data.items.length && <p>Листы сборки не найдены.</p>}
          </section>
          <ListLoadMore list={query} disabled={filters || invalidPeriod} />
        </>
      )}
      {filters && (
        <AdminModal title="Настройки поиска" onClose={() => setFilters(false)}>
          <div className="admin-form">
            <div className="receipt-grid">
              <TextField
                label="Дата получения с"
                type="date"
                value={from}
                onChange={setFrom}
              />
              <TextField
                label="Дата получения по"
                type="date"
                value={to}
                onChange={setTo}
                error={
                  invalidPeriod
                    ? "Дата окончания раньше даты начала."
                    : undefined
                }
              />
            </div>
            {canReadWarehouses && (
              <SelectField
                label="Склад"
                value={warehouseId}
                onChange={setWarehouseId}
                searchable
                options={[
                  { value: "", label: "Все склады" },
                  ...warehouses.map(({ id, name }) => ({
                    value: id,
                    label: name,
                  })),
                ]}
              />
            )}
            <SelectField
              label="Состояния"
              multiple
              value={states}
              onChange={setStates}
              placeholder="Все состояния"
              options={Object.entries(issueSheetStatus).map(
                ([value, label]) => ({ value, label }),
              )}
            />
            <button
              className="admin-primary-button"
              onClick={() => setFilters(false)}
            >
              Готово
            </button>
          </div>
        </AdminModal>
      )}
    </section>
  );
}
