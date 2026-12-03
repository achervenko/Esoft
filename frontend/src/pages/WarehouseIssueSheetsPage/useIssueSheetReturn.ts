import { useEffect, useState } from "react";
import { getApiErrorMessage } from "../../shared/api/api-error";

import {
  storageLocationsApi,
  type StorageLocation,
} from "../../shared/api/storage-locations-api";
import {
  issueSheetsApi,
  type IssueSheet,
  type IssueSheetLine,
} from "../../shared/api/warehouse-issue-sheets-api";
import { quantityMillis } from "../../shared/lib/warehouse-quantity";

import type { useIssueSheetPicking } from "./useIssueSheetPicking";
export type Allocation = NonNullable<IssueSheetLine["allocations"]>[number];
export function useIssueSheetReturn(
  sheet: IssueSheet,
  line: IssueSheetLine,
  conflictRevision: string | undefined,
  picking: ReturnType<typeof useIssueSheetPicking>,
) {
  const [returning, setReturning] = useState<Allocation>();
  const [returnLocation, setReturnLocation] = useState("");
  const [returnShelves, setReturnShelves] = useState<StorageLocation[]>();
  const [returnShelfError, setReturnShelfError] = useState<string>();
  const [quantity, setQuantity] = useState("");
  const amount = quantityMillis(quantity.replace(",", ".")) ?? 0n;
  const validReturn =
    !!returning &&
    amount > 0n &&
    amount <= (quantityMillis(returning.quantity) ?? 0n);
  const destination = returning && allocationLocation(returning);
  const isReturning = !!returning;
  useEffect(() => {
    if (!isReturning) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      const rows: StorageLocation[] = [];
      for (let page = 1; ; page++) {
        const result = await storageLocationsApi.list(
          new URLSearchParams({
            warehouseId: sheet.warehouseId,
            isActive: "true",
            page: String(page),
            limit: "100",
          }),
          signal,
        );
        rows.push(...result.items);
        if (!result.items.length || rows.length >= result.total) break;
      }
      if (!signal.aborted)
        setReturnShelves(
          rows.filter((row) => row.purpose === "STANDARD" && row.isActive),
        );
    })().catch((cause) => {
      if (!signal.aborted) setReturnShelfError(getApiErrorMessage(cause));
    });
    return () => controller.abort();
  }, [isReturning, sheet.warehouseId]);
  const returnOptions =
    returnShelves?.map((row) => ({
      value: row.id,
      label:
        row.id === returning?.fromLocationId ? destination!.name : row.name,
    })) ??
    (returning && destination
      ? [{ value: returning.fromLocationId, label: destination.name }]
      : []);
  const canReturn =
    validReturn && returnOptions.some(({ value }) => value === returnLocation);
  function open(allocation: Allocation) {
    setQuantity(allocation.quantity);
    picking.setError(undefined);
    setReturning(allocation);
    setReturnLocation(allocation.fromLocationId);
    setReturnShelves(undefined);
    setReturnShelfError(undefined);
  }
  function closeReturn() {
    setReturning(undefined);
    setQuantity("");
    picking.setError(undefined);
  }
  function save() {
    if (!returning || !canReturn) return;
    return picking.submit(
      JSON.stringify([
        "return",
        returning.id,
        returnLocation,
        amount.toString(),
      ]),
      async (requestKey) => {
        if (conflictRevision)
          await issueSheetsApi.openConflict(sheet.id, conflictRevision);
        await issueSheetsApi.returnToShelf(sheet.id, line.id, {
          toLocationId: returnLocation,
          allocations: [
            {
              allocationId: returning.id,
              quantity: quantity.replace(",", "."),
            },
          ],
          requestKey,
          revision: conflictRevision,
        });
        setReturning(undefined);
      },
    );
  }
  return {
    returning,
    destination,
    returnLocation,
    setReturnLocation,
    returnOptions,
    returnShelfError,
    quantity,
    setQuantity,
    canReturn,
    open,
    closeReturn,
    save,
  };
}
export function allocationLocation(allocation: Allocation) {
  const label = allocation.reservationId
    ? "Резерв заказа"
    : "Свободный остаток";
  const suffix = ` · ${label}`;
  const name = allocation.fromLocationName.endsWith(suffix)
    ? allocation.fromLocationName.slice(0, -suffix.length)
    : allocation.fromLocationName;
  return { name: name.replaceAll(" · ", " "), label };
}
