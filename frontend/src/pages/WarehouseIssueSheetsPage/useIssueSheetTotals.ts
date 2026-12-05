import { useEffect, useRef, useState } from "react";
import {
  ApiRequestError,
  getApiErrorMessage,
} from "../../shared/api/api-error";
import { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";

export function useIssueSheetTotals(sheetId: string, onDone: () => void) {
  const [snapshot, setSnapshot] =
    useState<Awaited<ReturnType<typeof issueSheetsApi.totals>>>();
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<string>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const reload = () => {
    setSnapshot(undefined);
    setLoadError(undefined);
    setRevision((value) => value + 1);
  };
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void issueSheetsApi
      .totals(sheetId, signal)
      .then((data) => {
        if (!signal.aborted) setSnapshot(data);
      })
      .catch((cause) => {
        if (!signal.aborted) setLoadError(getApiErrorMessage(cause));
      });
    return () => controller.abort();
  }, [sheetId, revision]);

  async function finalize() {
    if (!snapshot || busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(undefined);
    try {
      await issueSheetsApi.finalize(sheetId, snapshot.version);
      onDone();
    } catch (cause) {
      setError(getApiErrorMessage(cause));
      if (
        cause instanceof ApiRequestError &&
        [
          "WAREHOUSE_ISSUE_SHEET_TOTALS_CHANGED",
          "WAREHOUSE_ISSUE_SHEET_SOURCE_CONFLICT",
        ].includes(cause.code ?? "")
      )
        reload();
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return { snapshot, saving, error, loadError, reload, finalize };
}
