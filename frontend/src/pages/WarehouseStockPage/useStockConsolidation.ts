import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  warehouseStockApi,
  type StockDistribution,
  type StockConsolidationInput,
} from "../../shared/api/warehouse-stock-api";
import {
  ApiRequestError,
  getApiErrorMessage,
} from "../../shared/api/api-error";
import { useStorageChoices } from "../../shared/warehouse/useStorageChoices";
import {
  readPendingStockMovement,
  persistStockMovement,
  clearPendingStockMovement,
} from "./pending-stock-movement";
import { transferRequestKey } from "./stock-page.utils";
import {
  buildConsolidationMoves,
  consolidationTotal,
} from "./stock-consolidation.utils";

export function useStockConsolidation({
  actorId,
  data: initialData,
  canMoveReservations,
  onSaved,
  onSavingChange,
}: {
  actorId?: string | null;
  data: StockDistribution;
  canMoveReservations: boolean;
  onSaved: () => void;
  onSavingChange: (saving: boolean) => void;
}) {
  const [updatedData, setUpdatedData] = useState<StockDistribution>();
  const data = updatedData ?? initialData;
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [restored] = useState(() => {
    const saved = readPendingStockMovement(actorId);
    return saved?.kind === "consolidation" &&
      saved.input.itemId === data.item.id &&
      saved.input.fromWarehouseId === data.warehouse.id
      ? saved
      : null;
  });
  const [warehouseId, setWarehouse] = useState(
    restored?.warehouseId ?? data.warehouse.id,
  );
  const [locationId, setLocation] = useState(
    restored?.input.toLocationId ?? "",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<StockConsolidationInput | null>(
    restored?.input ?? null,
  );
  const busy = useRef(false);
  async function refreshContents() {
    try {
      setUpdatedData(
        await warehouseStockApi.distribution(data.item.id, data.warehouse.id),
      );
      setNeedsRefresh(false);
    } catch (failure) {
      setError(getApiErrorMessage(failure));
    }
  }
  useEffect(() => {
    onSavingChange(saving || !!pending);
  }, [saving, pending, onSavingChange]);
  const choices = useStorageChoices(true, warehouseId, true);
  const moves =
    pending?.moves ?? buildConsolidationMoves(data.locations, locationId);
  const requiresReservationPermission =
    !canMoveReservations &&
    moves.some((m) => m.distribution?.reservations.length);
  const displayTotal = consolidationTotal(moves);
  const canSubmit =
    !saving &&
    !needsRefresh &&
    (!!pending ||
      (!!locationId &&
        moves.length > 0 &&
        !choices.loading &&
        !choices.error &&
        !requiresReservationPermission));

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy.current || !canSubmit) return;
    busy.current = true;
    setSaving(true);
    onSavingChange(true);
    setError(null);
    const attempt = pending ?? {
      requestKey: transferRequestKey(),
      itemId: data.item.id,
      fromWarehouseId: data.warehouse.id,
      toLocationId: locationId,
      moves,
    };
    let owner: string;
    try {
      owner = await persistStockMovement(
        {
          kind: "consolidation",
          data,
          input: attempt,
          warehouseId,
        },
        actorId,
      );
    } catch (e) {
      setError(getApiErrorMessage(e));
      busy.current = false;
      setSaving(false);
      onSavingChange(!!pending);
      return;
    }
    setPending(attempt);
    try {
      await warehouseStockApi.consolidate(attempt);
      clearPendingStockMovement(attempt.requestKey, owner);
      setPending(null);
      onSavingChange(false);
      onSaved();
    } catch (error) {
      // Business conflicts are checked after the idempotency lookup. A retry
      // denied before that lookup (e.g. 401/403) cannot rule out an earlier commit.
      if (
        error instanceof ApiRequestError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408 &&
        (!pending ||
          (error.status === 409 &&
            error.code?.startsWith("WAREHOUSE_") &&
            error.code !== "WAREHOUSE_TRANSFER_REQUEST_CONFLICT"))
      ) {
        clearPendingStockMovement(attempt.requestKey, owner);
        setPending(null);
      }
      setError(getApiErrorMessage(error));
      if (
        error instanceof ApiRequestError &&
        error.code === "WAREHOUSE_CONSOLIDATION_CONTENTS_CHANGED"
      ) {
        setNeedsRefresh(true);
        await refreshContents();
      }
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function retryRefresh() {
    setSaving(true);
    await refreshContents();
    setSaving(false);
  }

  return {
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
  };
}
