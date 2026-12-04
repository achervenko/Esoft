import type { StockPosition } from "../../shared/api/warehouse-stock-api";
import { ListLoadMore } from "../../shared/ui/ListLoadMore";
import { Notice } from "../../shared/ui/Notice";
import { WarehouseDocumentLayout } from "../../shared/warehouse/WarehouseDocumentLayout";
import { WarehouseStockCards } from "./WarehouseStockCards";
import { WarehouseStockTable } from "./WarehouseStockTable";
import type { useWarehouseStock } from "./useWarehouseStock";

export function StockItemsOverview({
  page,
  onOpen,
}: {
  page: Pick<
    ReturnType<typeof useWarehouseStock>,
    "list" | "search" | "sort" | "setSort"
  >;
  onOpen: (row: StockPosition) => void;
}) {
  const { list } = page;
  const rows = list.data?.items ?? [];
  const stale = list.isPreviousData;
  return (
    <section
      className="stock-results"
      aria-label="Складские остатки"
      aria-busy={list.loading}
    >
      {list.error && (!list.data || stale) && (
        <Notice tone="error">
          {list.error}
          <button type="button" onClick={list.retry}>
            Повторить загрузку остатков
          </button>
        </Notice>
      )}
      {list.loading && !list.data ? (
        <p role="status">Загрузка остатков…</p>
      ) : (
        list.data && (
          <>
            {!rows.length && !list.error && (
              <p>
                {page.search
                  ? "По вашему запросу остатки не найдены."
                  : "Остатки не найдены."}
              </p>
            )}
            {rows.length > 0 && (
              <WarehouseDocumentLayout
                minTableWidth={940}
                cards={
                  <WarehouseStockCards
                    rows={rows}
                    disabled={stale}
                    onOpen={onOpen}
                  />
                }
                table={
                  <WarehouseStockTable
                    rows={rows}
                    sort={page.sort}
                    onSort={page.setSort}
                    onOpen={onOpen}
                    disabled={stale}
                  />
                }
              />
            )}
            {!stale && <ListLoadMore list={list} />}
          </>
        )
      )}
    </section>
  );
}
