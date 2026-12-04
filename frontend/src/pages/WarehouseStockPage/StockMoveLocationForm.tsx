import { useEffect, useRef, useState } from "react";
import {
  ApiRequestError,
  getApiErrorMessage,
} from "../../shared/api/api-error";
import {
  warehouseStockApi,
  type StockLocation,
} from "../../shared/api/warehouse-stock-api";
import { Notice } from "../../shared/ui/Notice";
import { SelectField } from "../../shared/ui/SelectField";
import { useStorageChoices } from "../../shared/warehouse/useStorageChoices";
import { formatStockQuantity, transferRequestKey } from "./stock-page.utils";

type Input = Parameters<typeof warehouseStockApi.moveLocation>[0];
const pendingKey = (id: string, actorId?: string | null) =>
  `warehouse:move-location:${actorId ?? ""}:${id}`;

export function pendingLocationMove(
  id: string,
  actorId?: string | null,
): Input | null {
  try {
    const input = JSON.parse(
      sessionStorage.getItem(pendingKey(id, actorId)) ?? "null",
    );
    return input?.fromLocationId === id &&
      typeof input.toLocationId === "string" &&
      typeof input.requestKey === "string"
      ? input
      : null;
  } catch {
    return null;
  }
}

export function StockMoveLocationForm({
  location,
  actorId,
  onClose,
  onSaved,
  onSavingChange,
}: {
  location: StockLocation;
  actorId?: string | null;
  onClose: () => void;
  onSaved: () => void;
  onSavingChange: (saving: boolean) => void;
}) {
  const [pending, setPending] = useState(() =>
    pendingLocationMove(location.id, actorId),
  );
  const [warehouseId, setWarehouse] = useState(location.warehouseId);
  const [destination, setDestination] = useState("");
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] =
    useState<
      Awaited<ReturnType<typeof warehouseStockApi.previewLocationTransfer>>
    >();
  const [previewError, setPreviewError] = useState<string>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    void warehouseStockApi
      .previewLocationTransfer(location.id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setPreview(data);
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setPreviewError(getApiErrorMessage(failure));
      });
    return () => controller.abort();
  }, [location.id, pending, revision]);
  const busy = useRef(false);
  const choices = useStorageChoices(!pending, warehouseId, true);
  const locations = choices.locations.filter(
    (place) => place.id !== location.id && place.purpose !== "ASSEMBLY",
  );
  const valid =
    !!pending ||
    (!!preview?.items.length &&
      !choices.loading &&
      !choices.error &&
      locations.some((place) => place.id === destination));
  return (
    <form
      className="admin-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || busy.current || (!pending && !preview)) return;
        const input = pending ?? {
          fromLocationId: location.id,
          toLocationId: destination,
          requestKey: transferRequestKey(),
          version: preview!.version,
        };
        busy.current = true;
        setSaving(true);
        onSavingChange(true);
        setError(undefined);
        void (async () => {
          try {
            sessionStorage.setItem(
              pendingKey(location.id, actorId),
              JSON.stringify(input),
            );
            setPending(input);
            await warehouseStockApi.moveLocation(input);
            sessionStorage.removeItem(pendingKey(location.id, actorId));
            onSaved();
          } catch (failure) {
            if (
              failure instanceof ApiRequestError &&
              failure.status >= 400 &&
              failure.status < 500 &&
              failure.status !== 408 &&
              (!pending ||
                (failure.status === 409 &&
                  failure.code !== "WAREHOUSE_TRANSFER_REQUEST_CONFLICT"))
            ) {
              sessionStorage.removeItem(pendingKey(location.id, actorId));
              setPreview(undefined);
              setPreviewError(undefined);
              setPending(null);
            }
            setError(getApiErrorMessage(failure));
          } finally {
            busy.current = false;
            setSaving(false);
            onSavingChange(false);
          }
        })();
      }}
    >
      <p>
        Исходное место: <strong>{location.name}</strong>
      </p>
      {pending ? (
        <Notice>Повторите запрос, чтобы подтвердить результат переноса.</Notice>
      ) : (
        <>
          <p>Будет перенесено всё содержимое места, включая резервы.</p>
          {preview ? (
            preview.items.length ? (
              <ul>
                {preview.items.map((item) => (
                  <li key={item.id}>
                    {item.name} ({item.article}) —{" "}
                    {formatStockQuantity(item.quantity)} {item.unit}
                    {item.reservedQuantity !== "0" &&
                      ` (в резерве ${formatStockQuantity(item.reservedQuantity)} ${item.unit})`}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Исходное место пустое.</p>
            )
          ) : (
            !previewError && <p role="status">Загрузка содержимого места…</p>
          )}
          {previewError && (
            <Notice tone="error">
              {previewError}
              <button
                type="button"
                onClick={() => {
                  setPreviewError(undefined);
                  setRevision((value) => value + 1);
                }}
              >
                Повторить загрузку
              </button>
            </Notice>
          )}
          <SelectField
            label="Склад назначения"
            value={warehouseId}
            searchable
            onChange={(id) => {
              setWarehouse(id);
              setDestination("");
            }}
            options={choices.warehouses.map((warehouse) => ({
              value: warehouse.id,
              label: warehouse.name,
            }))}
          />
          <SelectField
            label="Место назначения"
            value={destination}
            searchable
            onChange={setDestination}
            options={locations.map((place) => ({
              value: place.id,
              label: place.name,
            }))}
            disabled={choices.loading}
          />
          {choices.error && (
            <Notice tone="error">
              {choices.error}
              <button type="button" onClick={choices.retry}>
                Повторить загрузку
              </button>
            </Notice>
          )}
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="admin-form-actions">
        <button
          type="button"
          className="admin-secondary-button"
          disabled={saving}
          onClick={onClose}
        >
          Назад
        </button>
        <button
          type="submit"
          className="admin-primary-button"
          disabled={!valid || saving}
        >
          {saving
            ? "Перемещение…"
            : pending
              ? "Повторить запрос"
              : "Переместить всё"}
        </button>
      </div>
    </form>
  );
}
