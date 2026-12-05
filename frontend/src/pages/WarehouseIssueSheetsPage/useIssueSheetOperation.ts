import { useRef, useState } from "react";
import { ApiRequestError } from "../../shared/api/api-error";
import { issueSheetsApi } from "../../shared/api/warehouse-issue-sheets-api";
import { createRequestKey } from "../../shared/lib/request-key";

type Operation<K extends "pick" | "returnToShelf"> = {
  kind: K;
  lineId: string;
  input: Omit<Parameters<(typeof issueSheetsApi)[K]>[2], "requestKey">;
};
type Intent = Operation<"pick"> | Operation<"returnToShelf">;
type Pending = Intent & { key: string };

function readPending(storageKey: string | null): Pending | null {
  if (!storageKey) return null;
  return JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
}

function clearPending(storageKey: string, key: string) {
  if (readPending(storageKey)?.key === key)
    sessionStorage.removeItem(storageKey);
}

export function useIssueSheetOperation(
  sheetId: string,
  actorId?: string | null,
) {
  const storageKey = actorId
    ? `warehouse:sheet-operation:${JSON.stringify([actorId, sheetId])}`
    : null;
  const [recovering, setRecovering] = useState(() => {
    try {
      return !!readPending(storageKey);
    } catch {
      return false;
    }
  });
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function run(intent?: Intent, prepare?: () => Promise<unknown>) {
    if (running.current) return false;
    if (!storageKey) throw new Error("Не удалось определить пользователя.");
    running.current = true;
    setBusy(true);
    try {
      let saved = readPending(storageKey);
      if (intent) {
        if (saved) {
          setRecovering(true);
          return false;
        }
        await prepare?.();
        saved = { ...intent, key: createRequestKey() };
        sessionStorage.setItem(storageKey, JSON.stringify(saved));
      }
      if (!saved) return false;
      try {
        const result =
          saved.kind === "pick"
            ? await issueSheetsApi.pick(sheetId, saved.lineId, {
                ...saved.input,
                requestKey: saved.key,
              })
            : await issueSheetsApi.returnToShelf(sheetId, saved.lineId, {
                ...saved.input,
                requestKey: saved.key,
              });
        if (!result?.operationId)
          throw new Error("Сервер не подтвердил операцию.");
      } catch (cause) {
        // Authentication and transport failures leave the original result unknown.
        if (
          cause instanceof ApiRequestError &&
          [400, 404, 409, 422].includes(cause.status)
        ) {
          clearPending(storageKey, saved.key);
          setRecovering(false);
        } else setRecovering(true);
        throw cause;
      }
      clearPending(storageKey, saved.key);
      setRecovering(false);
      return true;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return { busy, recovering, run };
}

export type RunIssueSheetOperation = ReturnType<
  typeof useIssueSheetOperation
>["run"];
