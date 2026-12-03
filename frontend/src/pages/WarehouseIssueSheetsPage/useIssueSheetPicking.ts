import { useEffect, useRef, useState } from "react";
import { getApiErrorMessage } from "../../shared/api/api-error";

import {
  issueSheetsApi,
  type IssueSheet,
  type IssueSheetLine,
} from "../../shared/api/warehouse-issue-sheets-api";
import {
  warehouseStockApi,
  type StockDistribution,
} from "../../shared/api/warehouse-stock-api";
import { quantityMillis } from "../../shared/lib/warehouse-quantity";
import { createRequestKey } from "../../shared/lib/request-key";

export function useIssueSheetPicking({
  sheet,
  line,
  onSaved,
  onOperationError,
  refreshing,
}: {
  sheet: IssueSheet;
  line: IssueSheetLine;
  onSaved: () => void;
  onOperationError?: (cause: unknown) => boolean;
  refreshing: boolean;
}) {
  const [stock, setStock] = useState<StockDistribution>();
  const [location, setLocation] = useState("");
  const [quantity, setQuantity] = useState("");
  const [submitting, setSaving] = useState(false);
  const saving = submitting || refreshing;
  const [loadError, setLoadError] = useState<string>();
  const [error, setError] = useState<string>();
  const pending = useRef<{ payload: string; key: string }>(null);
  const canPick =
    !sheet.hasSourceConflict &&
    ["DRAFT", "READY", "IN_PROGRESS"].includes(sheet.status);
  const remaining = quantityMillis(line.remainingToPick) ?? 0n;

  useEffect(() => {
    if (!line.itemId || !canPick || remaining === 0n) return;
    const controller = new AbortController();
    void warehouseStockApi
      .distribution(line.itemId, sheet.warehouseId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setStock(result);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setLoadError(getApiErrorMessage(cause));
      });
    return () => controller.abort();
  }, [line.itemId, sheet.warehouseId, canPick, remaining]);

  const shelves = (stock?.locations ?? [])
    .filter(
      (row) =>
        row.location.isActive &&
        row.location.purpose === "STANDARD" &&
        !row.reservationMismatch,
    )
    .map((row) => {
      const own =
        (row.reservations ?? []).find(
          (entry) => entry.order.id === line.orderId,
        )?.quantity ?? "0";
      return {
        ...row.location,
        own: quantityMillis(own) ?? 0n,
        free: quantityMillis(row.freeQuantity) ?? 0n,
      };
    })
    .filter(({ own, free }) => own + free > 0n)
    .sort((a, b) => Number(b.own > 0n) - Number(a.own > 0n));
  const shelf = shelves.find(({ id }) => id === location);
  const amount = quantityMillis(quantity.replace(",", ".")) ?? 0n;
  const validPick =
    !!shelf &&
    amount > 0n &&
    amount <= remaining &&
    amount <= shelf.own + shelf.free;
  async function submit(
    payload: string,
    operation: (key: string) => Promise<unknown>,
  ) {
    if (saving) return;
    if (pending.current?.payload !== payload)
      pending.current = { payload, key: createRequestKey() };
    setSaving(true);
    setError(undefined);
    try {
      await operation(pending.current.key);
      pending.current = null;
      setQuantity("");
      onSaved();
    } catch (cause) {
      if (!onOperationError?.(cause)) setError(getApiErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }
  function pick() {
    if (!validPick) return;
    return submit(
      JSON.stringify(["pick", location, amount.toString()]),
      (requestKey) =>
        issueSheetsApi.pick(sheet.id, line.id, {
          fromLocationId: location,
          quantity: quantity.replace(",", "."),
          requestKey,
        }),
    );
  }
  return {
    canPick,
    remaining,
    stock,
    shelves,
    location,
    setLocation,
    quantity,
    setQuantity,
    validPick,
    loadError,
    saving,
    error,
    setError,
    submit,
    pick,
  };
}
