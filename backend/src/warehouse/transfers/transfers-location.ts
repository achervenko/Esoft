import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { assertTransactionPermission } from '../../auth/transaction-permission';
import { stockId } from '../stock/stock.validation';
import { lockWarehouse } from '../storage-structure/storage-structure.policy';
import type { WarehouseTransfersService } from './transfers.service';
import { parseTransfer } from './transfers.validation';
import { lockReservation } from '../reservations/reservation-common';

export function transferLocation(
  prisma: PrismaService,
  transfers: WarehouseTransfersService,
  value: unknown,
  actor: string,
) {
  const body = value as Record<string, unknown> | null;
  const { fromLocationId, toLocationId, requestKey } = parseTransfer({
    fromLocationId: body?.fromLocationId,
    toLocationId: body?.toLocationId,
    requestKey: body?.requestKey,
    itemId: '1',
    quantity: '1',
  });
  const expectedVersion = body?.version;
  if (
    expectedVersion !== undefined &&
    (typeof expectedVersion !== 'string' ||
      !/^[a-f0-9]{64}$/.test(expectedVersion))
  )
    throw new BadRequestException('Некорректная версия содержимого места.');
  const from = stockId(fromLocationId, 'fromLocationId');
  const to = stockId(toLocationId, 'toLocationId');
  const hash = createHash('sha256')
    .update(
      JSON.stringify([
        'location',
        fromLocationId,
        toLocationId,
        ...(expectedVersion ? [expectedVersion] : []),
      ]),
    )
    .digest('hex');
  return prisma.$transaction(
    async (tx) => {
      await assertTransactionPermission(
        tx,
        actor,
        'warehouse.transfers.manage',
      );
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['warehouse:transfer', actor, requestKey])},0))`;
      const previous = await tx.warehouseTransfer.findUnique({
        where: {
          createdByUserId_requestKey: { createdByUserId: actor, requestKey },
        },
      });
      if (previous) {
        const snapshot = previous.snapshot as {
          locationMove?: {
            hash: string;
            ids: string[];
            hasReservations: boolean;
          };
        } | null;
        if (snapshot?.locationMove?.hash !== hash)
          throw new ConflictException({
            code: 'WAREHOUSE_TRANSFER_REQUEST_CONFLICT',
            message: 'Ключ уже использован с другими данными.',
          });
        if (snapshot.locationMove.hasReservations)
          await assertTransactionPermission(
            tx,
            actor,
            'warehouse.reservations.manage',
          );
        return { ids: snapshot.locationMove.ids };
      }
      const ids = [from, to].sort((a, b) => (a < b ? -1 : 1));
      const locations = await tx.warehouseStorageLocation.findMany({
        where: { id: { in: ids } },
      });
      if (locations.length !== 2)
        throw new NotFoundException('Место хранения не найдено.');
      for (const id of [
        ...new Set(locations.map((location) => location.warehouseId)),
      ].sort((a, b) => (a < b ? -1 : 1)))
        await lockWarehouse(tx, id, true);
      // Stock writers take a shared lock on each location before touching balances.
      await tx.$queryRaw`SELECT id FROM warehouse_storage_locations WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
      const active = await tx.warehouseStorageLocation.count({
        where: { id: { in: ids }, isActive: true, purpose: 'STANDARD' },
      });
      if (active !== 2)
        throw new ConflictException(
          'Выберите два активных обычных места хранения.',
        );
      const { balances, allocations, version } = await readLocationSnapshot(
        tx,
        from,
      );
      if (expectedVersion !== version)
        throw new ConflictException({
          code: 'WAREHOUSE_LOCATION_CONTENTS_CHANGED',
          message:
            'Содержимое места изменилось. Проверьте актуальные остатки и подтвердите перенос заново.',
        });
      if (!balances.length)
        throw new ConflictException('Исходное место пустое.');
      if (allocations.length)
        await assertTransactionPermission(
          tx,
          actor,
          'warehouse.reservations.manage',
        );
      const byItem = new Map<bigint, typeof allocations>();
      for (const allocation of allocations) {
        const itemId = allocation.reservation.itemId;
        const group = byItem.get(itemId);
        if (group) group.push(allocation);
        else byItem.set(itemId, [allocation]);
      }
      const positiveItems = new Set(balances.map(({ itemId }) => itemId));
      if ([...byItem.keys()].some((itemId) => !positiveItems.has(itemId)))
        throw new ConflictException('Фактический остаток меньше резерва.');
      const ordered = allocations
        .map((row) => row.reservation)
        .sort(
          (a, b) =>
            a.orderId.localeCompare(b.orderId) ||
            (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0),
        );
      for (const { orderId, itemId } of ordered)
        await lockReservation(tx, orderId, itemId);
      const moved: string[] = [];
      for (const [index, balance] of balances.entries()) {
        const reserved = byItem.get(balance.itemId) ?? [];
        const free = reserved.reduce(
          (quantity, row) => quantity.minus(row.quantity),
          balance.quantity,
        );
        if (free.lt(0))
          throw new ConflictException('Фактический остаток меньше резерва.');
        const digest = createHash('sha256')
          .update(JSON.stringify(['location', actor, requestKey, index]))
          .digest('hex');
        const result = await transfers.createInTransaction(
          tx,
          parseTransfer({
            fromLocationId,
            toLocationId,
            itemId: String(balance.itemId),
            quantity: balance.quantity.toString(),
            requestKey:
              index === 0
                ? requestKey
                : `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`,
            ...(reserved.length && {
              distribution: {
                freeQuantity: free.toString(),
                reservations: reserved.map((row) => ({
                  reservationId: row.reservationId,
                  quantity: row.quantity.toString(),
                })),
              },
            }),
          }),
          actor,
        );
        moved.push(result.id);
      }
      const first = await tx.warehouseTransfer.findUniqueOrThrow({
        where: { id: BigInt(moved[0]) },
      });
      await tx.warehouseTransfer.update({
        where: { id: first.id },
        data: {
          snapshot: {
            ...(first.snapshot as Prisma.JsonObject),
            locationMove: {
              hash,
              ids: moved,
              hasReservations: !!allocations.length,
            },
          },
        },
      });
      return { ids: moved };
    },
    { timeout: 30000 },
  );
}

async function readLocationSnapshot(
  tx: Prisma.TransactionClient,
  from: bigint,
) {
  const balances = await tx.warehouseBalance.findMany({
    where: { storageLocationId: from, quantity: { gt: 0 } },
    select: {
      itemId: true,
      quantity: true,
      item: { select: { article: true, name: true, unit: true } },
    },
    orderBy: { itemId: 'asc' },
  });
  const allocations = await tx.warehouseReservationAllocation.findMany({
    where: { locationId: from, quantity: { gt: 0 } },
    select: {
      reservationId: true,
      quantity: true,
      reservation: { select: { itemId: true, orderId: true } },
    },
    orderBy: { reservationId: 'asc' },
  });
  const version = createHash('sha256')
    .update(
      JSON.stringify([
        balances.map((row) => [String(row.itemId), row.quantity.toString()]),
        allocations.map((row) => [row.reservationId, row.quantity.toString()]),
      ]),
    )
    .digest('hex');
  return { balances, allocations, version };
}

export function previewLocationTransfer(
  prisma: PrismaService,
  id: string,
  actor: string,
) {
  const from = stockId(id, 'locationId');
  return prisma.$transaction(
    async (tx) => {
      await assertTransactionPermission(
        tx,
        actor,
        'warehouse.transfers.manage',
      );
      const location = await tx.warehouseStorageLocation.findUnique({
        where: { id: from },
        select: { purpose: true, isActive: true },
      });
      if (!location) throw new NotFoundException('Место хранения не найдено.');
      if (location.purpose !== 'STANDARD' || !location.isActive)
        throw new ConflictException(
          'Выберите активное обычное место хранения.',
        );
      const { balances, allocations, version } = await readLocationSnapshot(
        tx,
        from,
      );
      const reserved = new Map<bigint, Prisma.Decimal>();
      for (const { reservation, quantity } of allocations)
        reserved.set(
          reservation.itemId,
          (reserved.get(reservation.itemId) ?? new Prisma.Decimal(0)).plus(
            quantity,
          ),
        );
      return {
        version,
        items: balances.map(({ itemId, item, quantity }) => ({
          id: String(itemId),
          ...item,
          quantity: quantity.toString(),
          reservedQuantity: reserved.get(itemId)?.toString() ?? '0',
        })),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
