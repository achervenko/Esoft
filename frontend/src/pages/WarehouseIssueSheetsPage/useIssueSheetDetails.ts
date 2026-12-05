import { useCallback, useEffect, useState } from "react";
import {
  ApiRequestError,
  getApiErrorMessage,
} from "../../shared/api/api-error";
import { setHashRoute } from "../../lib/hash-router";
import {
  issueSheetsApi,
  type IssueSheet,
  type IssueSheetLine,
} from "../../shared/api/warehouse-issue-sheets-api";
import { listAllWarehouses } from "../../shared/warehouse/list-warehouses";
export function useIssueSheetDetails(id: string, canReadWarehouses: boolean) {
  const [data, setData] = useState<{
    sheet: IssueSheet;
    lines: IssueSheetLine[];
  }>();
  const [warehouseName, setWarehouseName] = useState<string>();
  const [error, setError] = useState<string>();
  const [revision, retry] = useState(0);
  const [loadedRevision, setLoadedRevision] = useState(0);
  const reload = useCallback(() => {
    setError(undefined);
    retry((value) => value + 1);
  }, []);

  function leaveBusySheet(cause: unknown) {
    if (
      !(cause instanceof ApiRequestError) ||
      cause.code !== "WAREHOUSE_ISSUE_SHEET_CONFLICT_BUSY"
    )
      return false;
    setHashRoute("#/warehouse/issue-sheets?conflictBusy=1");
    return true;
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.all([
      issueSheetsApi.get(id, signal),
      issueSheetsApi.lines(id, signal),
    ])
      .then(([sheet, lines]) => {
        if (!signal.aborted)
          setData({
            sheet,
            lines,
          });
      })
      .catch((cause: unknown) => {
        if (!signal.aborted && !leaveBusySheet(cause))
          setError(getApiErrorMessage(cause));
      })
      .finally(() => {
        if (!signal.aborted) setLoadedRevision(revision);
      });
    return () => controller.abort();
  }, [id, revision]);

  const sheet = data?.sheet;
  useEffect(() => {
    if (!sheet || !["DRAFT", "READY", "IN_PROGRESS"].includes(sheet.status))
      return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const latest = await issueSheetsApi.get(id, signal);
        if (signal.aborted) return;
        if (
          latest.conflictRevision !== sheet?.conflictRevision ||
          latest.sourceHash !== sheet?.sourceHash ||
          latest.itemAvailabilityRevision !== sheet?.itemAvailabilityRevision ||
          latest.relatedPickedSheet?.id !== sheet?.relatedPickedSheet?.id ||
          latest.relatedPickedSheet?.name !== sheet?.relatedPickedSheet?.name ||
          latest.status !== sheet?.status
        ) {
          reload();
          return;
        }
      } catch (cause) {
        if (signal.aborted || leaveBusySheet(cause)) return;
      }
      timer = setTimeout(check, 5000);
    }
    timer = setTimeout(check, 5000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [id, sheet, reload, revision]);

  const warehouseId = data?.sheet.warehouseId;
  useEffect(() => {
    if (!canReadWarehouses || !warehouseId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void listAllWarehouses(false, signal)
      .then((warehouses) => {
        if (!signal.aborted)
          setWarehouseName(
            warehouses.find((warehouse) => warehouse.id === warehouseId)?.name,
          );
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [canReadWarehouses, warehouseId]);
  return {
    data,
    warehouseName,
    error,
    reload,
    refreshing: revision !== loadedRevision || !!error,
  };
}
