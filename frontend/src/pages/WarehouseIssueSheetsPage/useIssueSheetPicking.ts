import { useEffect, useState } from "react";
import {
  ApiRequestError,
  getApiErrorMessage,
} from "../../shared/api/api-error";

import {
  type IssueSheet,
  type IssueSheetLine,
} from "../../shared/api/warehouse-issue-sheets-api";
import {
  warehouseStockApi,
  type StockDistribution,
} from "../../shared/api/warehouse-stock-api";
import { quantityMillis } from "../../shared/lib/warehouse-quantity";
import type { RunIssueSheetOperation } from "./useIssueSheetOperation";

export function useIssueSheetPicking({
  sheet,
  runOperation,
  line,
  onSaved,
  onOperationError,
  refreshing,
}: {
  sheet: IssueSheet;
  runOperation: RunIssueSheetOperation;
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
  const canPick =
    !sheet.hasSourceConflict &&
    line.matchingStatus === "MATCHED" &&
    !line.itemIssue &&
    !line.error &&
    !line.orderError &&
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
    canPick &&
    !!shelf &&
    amount > 0n &&
    amount <= remaining &&
    amount <= shelf.own + shelf.free;
  async function submit(
    intent: NonNullable<Parameters<RunIssueSheetOperation>[0]>,
    prepare?: () => Promise<unknown>,
  ) {
    if (saving) return;
    setSaving(true);
    setError(undefined);
    try {
      if (!(await runOperation(intent, prepare))) return false;
      setQuantity("");
      onSaved();
      return true;
    } catch (cause) {
      if (
        cause instanceof ApiRequestError &&
        cause.code === "WAREHOUSE_ISSUE_SHEET_ITEM_CHANGED"
      ) {
        setLocation("");
        setQuantity("");
        onSaved();
      }
      if (!onOperationError?.(cause)) setError(getApiErrorMessage(cause));
      if (
        cause instanceof ApiRequestError &&
        [
          "WAREHOUSE_ISSUE_SHEET_ITEM_UNAVAILABLE",
          "WAREHOUSE_ISSUE_SHEET_UNIT_MISMATCH",
        ].includes(cause.code ?? "")
      )
        onSaved();
    } finally {
      setSaving(false);
    }
  }
  function pick() {
    const { itemId } = line;
    if (!itemId || !validPick) return;
    return submit({
      kind: "pick",
      lineId: line.id,
      input: {
        itemId,
        fromLocationId: location,
        quantity: quantity.replace(",", "."),
      },
    });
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
