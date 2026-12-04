import { useState } from "react";
import {
  warehouseStockApi,
  type StockDistribution,
  type StockLocation,
  type StockLocationItem,
} from "../../shared/api/warehouse-stock-api";
import { useIncrementalList } from "../../shared/lib/useIncrementalList";
import { AdminModal } from "../../shared/ui/AdminModal";
import { ListLoadMore } from "../../shared/ui/ListLoadMore";
import { Notice } from "../../shared/ui/Notice";
import { StockAdjustmentForm } from "./StockAdjustmentForm";
import { StockTransferForm } from "./StockTransferForm";
import { StockMoveAllButton } from "./StockMoveAllButton";
import {
  pendingLocationMove,
  StockMoveLocationForm,
} from "./StockMoveLocationForm";
import {
  StockDistributionTable,
  type StockDistributionSource,
} from "./StockDistributionTable";

export type StockLocationPermissions = {
  actorId?: string | null;
  canTransfer: boolean;
  canAdjust: boolean;
  canMoveReservations: boolean;
};

type Operation =
  | ({ data: StockDistribution } & (
      | { kind: "transfer"; source: StockDistributionSource }
      | {
          kind: "adjust";
          source: StockDistributionSource;
          wholeLocation?: boolean;
        }
    ))
  | { kind: "move-location" };

export function StockLocationModal({
  location,
  actorId,
  canTransfer,
  canAdjust,
  canMoveReservations,
  onClose,
  onChanged,
}: StockLocationPermissions & {
  location: StockLocation;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const [operation, setOperation] = useState<Operation>();
  const [saving, setSaving] = useState(false);
  const list = useIncrementalList({
    enabled: true,
    queryKey: JSON.stringify([location.id, revision]),
    getKey: (row: StockLocationItem) => row.id,
    loadPage: (offset, signal) =>
      warehouseStockApi.locationContents(
        location.id,
        new URLSearchParams({ page: String(offset / 50 + 1), limit: "50" }),
        signal,
      ),
  });
  const entries = (list.data?.items ?? []).map((row): StockDistribution => ({
    ...row,
    item: { ...row.item, photo: null },
    warehouse: location.warehouse,
    totalQuantity: row.quantity,
    locations: [{ ...row, balanceId: row.id, location }],
  }));
  const byBalance = new Map(
    entries.map((entry) => [entry.locations[0].balanceId, entry]),
  );
  const assembly = location.purpose === "ASSEMBLY";
  const closeOperation = () => setOperation(undefined);
  const saved = () => {
    closeOperation();
    setRevision((value) => value + 1);
    onChanged();
  };

  let title = `Номенклатура (${location.name})`;
  let content = (
    <div className="admin-form" aria-busy={list.loading}>
      {assembly && (
        <Notice>Товар в зоне сборки закреплён за листами сборки.</Notice>
      )}
      {list.loading && !list.data && <p role="status">Загрузка остатков…</p>}
      {list.error && !list.data && (
        <Notice tone="error">
          {list.error}
          <button
            type="button"
            className="admin-secondary-button"
            onClick={list.retry}
          >
            Повторить загрузку
          </button>
        </Notice>
      )}
      {list.data && !entries.length && <p>Место хранения пустое.</p>}
      {entries.length > 0 && (
        <StockDistributionTable
          locationEntries={entries}
          loading={list.loading}
          error={list.error}
          canTransfer={canTransfer && !assembly}
          canAdjust={canAdjust && !assembly}
          canMoveReservations={canMoveReservations}
          onTransfer={(source) => {
            const data = byBalance.get(source.balance.balanceId);
            if (data) setOperation({ kind: "transfer", data, source });
          }}
          onAdjust={(balance, reservationId, wholeLocation) => {
            const data = byBalance.get(balance.balanceId);
            if (data)
              setOperation({
                kind: "adjust",
                data,
                source: { balance, reservationId },
                wholeLocation,
              });
          }}
        />
      )}
      <ListLoadMore list={list} />
      {canTransfer && !assembly && (
        <StockMoveAllButton
          disabled={
            !pendingLocationMove(location.id, actorId) &&
            (!entries.length ||
              list.loading ||
              !!list.error ||
              !location.isActive ||
              !location.warehouse.isActive)
          }
          onClick={() => setOperation({ kind: "move-location" })}
        />
      )}
    </div>
  );

  if (operation?.kind === "adjust") {
    title = operation.wholeLocation
      ? "Пересчитать место хранения"
      : "Исправить количество";
    const { balance, reservationId } = operation.source;
    content = (
      <StockAdjustmentForm
        actorId={actorId}
        data={operation.data}
        balance={balance}
        portion={
          operation.wholeLocation
            ? undefined
            : {
                reservationId,
                quantity: reservationId
                  ? (balance.reservations?.find(
                      (row) => row.reservationId === reservationId,
                    )?.quantity ?? "0")
                  : balance.freeQuantity,
              }
        }
        onSavingChange={setSaving}
        onClose={closeOperation}
        onSaved={saved}
      />
    );
  } else if (operation?.kind === "transfer") {
    title = "Переместить остаток";
    content = (
      <StockTransferForm
        actorId={actorId}
        embedded
        data={operation.data}
        source={operation.source.balance}
        reservationId={operation.source.reservationId}
        canMoveReservations={canMoveReservations}
        onSavingChange={setSaving}
        onClose={closeOperation}
        onSaved={saved}
      />
    );
  } else if (operation?.kind === "move-location") {
    title = "Переместить всё";
    content = (
      <StockMoveLocationForm
        location={location}
        actorId={actorId}
        onSavingChange={setSaving}
        onClose={closeOperation}
        onSaved={saved}
      />
    );
  }

  return (
    <AdminModal
      className="stock-transfer-modal stock-location-modal"
      title={title}
      isCloseDisabled={!!operation && saving}
      onClose={operation ? closeOperation : onClose}
    >
      {content}
    </AdminModal>
  );
}
