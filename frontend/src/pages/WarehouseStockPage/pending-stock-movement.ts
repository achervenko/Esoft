import {
  warehouseStockApi,
  type StockDistribution,
  type StockPosition,
  type StockTransferInput,
  type StockConsolidationInput,
} from "../../shared/api/warehouse-stock-api";
import type { StockDistributionSource } from "./StockDistributionTable";
const legacyKey = "warehouse:pending-movement";
const keyFor = (actorId: string) => `${legacyKey}:${actorId}`;
type Common = {
  data: StockDistribution;
  warehouseId: string;
  actorId?: string;
};
export type PendingStockMovement = Common &
  (
    | {
        kind: "transfer";
        input: StockTransferInput;
        source: StockDistributionSource;
      }
    | { kind: "consolidation"; input: StockConsolidationInput }
  );
function readRecord(key: string): PendingStockMovement | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return saved &&
      ["transfer", "consolidation"].includes(saved.kind) &&
      saved.input?.requestKey &&
      saved.data?.item?.id &&
      saved.data?.warehouse?.id
      ? saved
      : null;
  } catch {
    return null;
  }
}
export function readPendingStockMovement(actorId?: string | null) {
  if (!actorId) return null;
  const saved = readRecord(keyFor(actorId)) ?? readRecord(legacyKey);
  return saved?.actorId === actorId ? saved : null;
}
export async function persistStockMovement(
  record: PendingStockMovement,
  expectedActorId?: string | null,
) {
  const actorId = await warehouseStockApi.currentUserId();
  const previous = readPendingStockMovement(actorId);
  if (
    !actorId ||
    (expectedActorId && expectedActorId !== actorId) ||
    (previous && previous.input.requestKey !== record.input.requestKey)
  )
    throw new Error(
      "Сначала подтвердите предыдущее перемещение под тем же пользователем.",
    );
  sessionStorage.setItem(
    keyFor(actorId),
    JSON.stringify({ ...record, actorId }),
  );
  if (readRecord(legacyKey)?.actorId === actorId)
    sessionStorage.removeItem(legacyKey);
  return actorId;
}
export function clearPendingStockMovement(requestKey: string, actorId: string) {
  if (readPendingStockMovement(actorId)?.input.requestKey === requestKey)
    sessionStorage.removeItem(keyFor(actorId));
}
export function pendingStockPosition(
  actorId?: string | null,
): StockPosition | null {
  const saved = readPendingStockMovement(actorId);
  if (!saved) return null;
  const { data } = saved;
  return {
    id: `${data.item.id}:${data.warehouse.id}`,
    item: data.item,
    warehouse: data.warehouse,
    quantity: data.totalQuantity,
    reservedQuantity: data.reservedQuantity,
    freeQuantity: data.freeQuantity,
    reservationMismatch: data.reservationMismatch,
    locationsCount: data.locations.length,
    locationsPreview: data.locations.map((b) => ({
      location: b.location,
      quantity: b.quantity,
      reservedQuantity: b.reservedQuantity,
      freeQuantity: b.freeQuantity,
      reservationMismatch: b.reservationMismatch,
    })),
  };
}
