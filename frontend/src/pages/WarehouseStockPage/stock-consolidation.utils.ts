import type {
  StockConsolidationInput,
  StockDistribution,
} from "../../shared/api/warehouse-stock-api";
import { quantityMillis } from "./stock-page.utils";

export function buildConsolidationMoves(
  locations: StockDistribution["locations"],
  locationId: string,
): StockConsolidationInput["moves"] {
  return locations
    .filter(
      (b) => b.location.id !== locationId && b.location.purpose !== "ASSEMBLY",
    )
    .filter((b) => (quantityMillis(b.quantity) ?? 0n) > 0n)
    .map((b) => ({
      fromLocationId: b.location.id,
      quantity: b.quantity,
      ...(b.reservations?.length
        ? {
            distribution: {
              freeQuantity: b.freeQuantity ?? "0",
              reservations: b.reservations.map(
                ({ reservationId, quantity }) => ({
                  reservationId,
                  quantity,
                }),
              ),
            },
          }
        : {}),
    }));
}

export function consolidationTotal(moves: StockConsolidationInput["moves"]) {
  const total = moves.reduce(
    (sum, m) => sum + (quantityMillis(m.quantity) ?? 0n),
    0n,
  );
  return `${total / 1000n}.${(total % 1000n).toString().padStart(3, "0")}`.replace(
    /\.?0+$/,
    "",
  );
}
