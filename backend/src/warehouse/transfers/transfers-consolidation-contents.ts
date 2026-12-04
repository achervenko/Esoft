import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { parseConsolidation } from './transfers-consolidation.validation';

export async function assertConsolidationContents(
  tx: Prisma.TransactionClient,
  input: ReturnType<typeof parseConsolidation>,
) {
  const itemId = BigInt(input.itemId);
  const locationFilter = {
    warehouseId: BigInt(input.fromWarehouseId),
    purpose: 'STANDARD' as const,
    id: { not: BigInt(input.toLocationId) },
  };
  const balances = await tx.warehouseBalance.findMany({
    where: { itemId, quantity: { gt: 0 }, storageLocation: locationFilter },
    select: { storageLocationId: true, quantity: true },
  });
  const allocations = await tx.warehouseReservationAllocation.findMany({
    where: {
      reservation: { itemId },
      location: locationFilter,
      quantity: { gt: 0 },
    },
    select: { locationId: true, reservationId: true, quantity: true },
  });
  const byLocation = new Map<string, Map<string, string>>();
  for (const row of allocations) {
    const id = String(row.locationId);
    const reservations = byLocation.get(id) ?? new Map<string, string>();
    reservations.set(row.reservationId, row.quantity.toString());
    byLocation.set(id, reservations);
  }
  const byBalance = new Map(
    balances.map((row) => [String(row.storageLocationId), row.quantity]),
  );
  if (
    balances.length !== input.moves.length ||
    allocations.some((row) => !byBalance.has(String(row.locationId))) ||
    input.moves.some((move) => {
      const reservations = byLocation.get(move.fromLocationId);
      const expected = move.distribution?.reservations ?? [];
      return (
        !byBalance.get(move.fromLocationId)?.eq(move.quantity) ||
        (reservations?.size ?? 0) !== expected.length ||
        expected.some(
          (row) => reservations?.get(row.reservationId) !== row.quantity,
        )
      );
    })
  )
    throw new ConflictException({
      code: 'WAREHOUSE_CONSOLIDATION_CONTENTS_CHANGED',
      message:
        'Остатки на исходных полках изменились. Проверьте актуальные количества и подтвердите перенос заново.',
    });
}
