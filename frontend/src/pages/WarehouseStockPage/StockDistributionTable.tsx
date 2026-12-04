import "./StockDistributionTable.css";
import { ClipboardCheck, Forklift, Pencil } from "lucide-react";
import { AppTable } from "../../shared/ui/AppTable";
import { WarehouseDocumentCards } from "../../shared/warehouse/WarehouseDocumentCards";
import { WarehouseDocumentLayout } from "../../shared/warehouse/WarehouseDocumentLayout";
import type { StockDistribution } from "../../shared/api/warehouse-stock-api";
import { formatStockQuantity, quantityMillis } from "./stock-page.utils";
export type StockDistributionSource = {
  reservationId?: string;
  balance: StockDistribution["locations"][number];
};
export type StockDistributionActions = {
  canTransfer: boolean;
  canAdjust: boolean;
  canMoveReservations?: boolean;
  onTransfer: (source: StockDistributionSource) => void;
  onAdjust: (
    balance: StockDistribution["locations"][number],
    reservationId?: string,
    wholeLocation?: boolean,
  ) => void;
};
export function StockDistributionTable({
  data,
  locationEntries,
  loading,
  error,
  canTransfer,
  canAdjust,
  canMoveReservations = false,
  onTransfer,
  onAdjust,
}: StockDistributionActions & {
  data?: StockDistribution;
  locationEntries?: StockDistribution[];
  loading: boolean;
  error: string | null;
}) {
  const entries = locationEntries ?? (data ? [data] : []);
  const rows = entries.flatMap((entry) =>
    entry.locations.flatMap((balance) => {
      const assembly = balance.location.purpose === "ASSEMBLY";
      const physical = quantityMillis(balance.quantity) ?? 0n;
      const free = assembly
        ? physical - (quantityMillis(balance.reservedQuantity) ?? 0n)
        : (quantityMillis(balance.freeQuantity) ?? 0n);
      const portions = [
        ...(free > 0n && physical > 0n
          ? [
              {
                quantity: assembly
                  ? `${free / 1000n}.${String(free % 1000n).padStart(3, "0")}`.replace(
                      /\.?0+$/,
                      "",
                    )
                  : balance.freeQuantity,
                reservation: null,
              },
            ]
          : []),
        ...(balance.reservations ?? [])
          .filter(({ quantity }) => (quantityMillis(quantity) ?? 0n) > 0n)
          .map((reservation) => ({
            quantity: reservation.quantity,
            reservation,
          })),
      ];
      return portions.map(({ quantity, reservation }, index) => ({
        id: `${balance.balanceId}:${reservation?.reservationId ?? "free"}`,
        entry,
        balance,
        reservation,
        assembly,
        quantity: `${formatStockQuantity(quantity)} ${entry.item.unit}`,
        recount: index === 0 && !!balance.reservations?.length,
      }));
    }),
  );
  type Row = (typeof rows)[number];
  const title = ({ entry, balance }: Row) =>
    locationEntries ? entry.item.name : balance.location.name;
  const details = ({ entry, balance, reservation, assembly }: Row) => (
    <>
      {locationEntries && (
        <small className="receipt-hint">{entry.item.article}</small>
      )}
      {!balance.location.isActive && (
        <small className="receipt-hint">Место неактивно</small>
      )}
      {reservation && (
        <small className="receipt-hint">
          Резерв: {reservation.order.number}
        </small>
      )}
      {(locationEntries || assembly) && !reservation && (
        <small className="receipt-hint">
          {assembly ? "На сборке без резерва" : "Свободный остаток"}
        </small>
      )}
      {balance.reservationMismatch && (
        <small className="receipt-hint">
          Фактический остаток меньше резерва
        </small>
      )}
    </>
  );
  const recount = ({ balance, recount, assembly }: Row) =>
    canAdjust &&
    !assembly &&
    recount && (
      <button
        type="button"
        className="stock-adjust-button"
        aria-label={`Пересчитать место: ${balance.location.name}`}
        title="Пересчитать весь остаток на месте"
        disabled={loading || !!error}
        onClick={() => onAdjust(balance, undefined, true)}
      >
        <ClipboardCheck size={16} aria-hidden="true" />
      </button>
    );
  const adjust = ({ balance, reservation, assembly }: Row) =>
    canAdjust &&
    !assembly && (
      <button
        type="button"
        className="stock-adjust-button"
        aria-label={`Исправить количество: ${balance.location.name}`}
        title="Исправить количество"
        disabled={loading || !!error}
        onClick={() => onAdjust(balance, reservation?.reservationId)}
      >
        <Pencil size={16} aria-hidden="true" />
      </button>
    );
  const transfer = ({ entry, balance, reservation, assembly }: Row) =>
    canTransfer &&
    !assembly && (
      <button
        type="button"
        className="admin-secondary-button stock-transfer-icon-button"
        aria-label="Переместить"
        title="Переместить"
        disabled={
          loading ||
          !!error ||
          !entry.item.isActive ||
          !entry.warehouse.isActive ||
          !balance.location.isActive ||
          balance.reservationMismatch ||
          (!!reservation && !canMoveReservations)
        }
        onClick={() =>
          onTransfer({
            balance,
            ...(reservation && { reservationId: reservation.reservationId }),
          })
        }
      >
        <Forklift size={20} aria-hidden="true" />
      </button>
    );
  return (
    <WarehouseDocumentLayout
      minTableWidth={canAdjust || canTransfer ? 500 : 360}
      cards={
        <WarehouseDocumentCards
          label="Распределение остатков"
          items={rows}
          getClassName={() => undefined}
          document={(row) => (
            <strong className="stock-card-title receipt-document-label">
              {title(row)}
            </strong>
          )}
          warehouse={details}
          metricLabel="Количество"
          metric={(row) => <strong>{row.quantity}</strong>}
          actions={
            canAdjust || canTransfer
              ? (row) => (
                  <div className="stock-card-actions">
                    {recount(row)}
                    {adjust(row)}
                    {transfer(row)}
                  </div>
                )
              : undefined
          }
        />
      }
      table={
        <AppTable incremental={false}>
          <thead>
            <tr>
              <th>{locationEntries ? "Номенклатура" : "Место хранения"}</th>
              <th className="stock-distribution-quantity">Количество</th>
              {canTransfer && (
                <th
                  className="stock-transfer-action-column"
                  aria-label="Действия"
                />
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  {locationEntries ? <strong>{title(row)}</strong> : title(row)}
                  {recount(row)}
                  {details(row)}
                </td>
                <td className="stock-distribution-quantity">
                  <span
                    className={
                      canAdjust ? "stock-quantity-editable" : undefined
                    }
                  >
                    <span className="stock-quantity-value">{row.quantity}</span>
                    {adjust(row)}
                  </span>
                </td>
                {canTransfer && (
                  <td className="stock-transfer-action-column">
                    {transfer(row)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </AppTable>
      }
    />
  );
}
