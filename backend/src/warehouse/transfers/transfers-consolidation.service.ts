import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { assertTransactionPermission } from '../../auth/transaction-permission';
import { lockReservation } from '../reservations/reservation-common';
import { WarehouseStockService } from '../stock/stock.service';
import { stockId } from '../stock/stock.validation';
import { lockWarehouse } from '../storage-structure/storage-structure.policy';
import { WarehouseTransfersService } from './transfers.service';
import { parseConsolidation } from './transfers-consolidation.validation';
import { assertConsolidationContents } from './transfers-consolidation-contents';
import {
  previewLocationTransfer,
  transferLocation,
} from './transfers-location';

@Injectable()
export class WarehouseTransferConsolidationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: WarehouseStockService,
    private readonly transfers: WarehouseTransfersService,
  ) {}
  transferLocation(value: unknown, actor: string) {
    return transferLocation(this.prisma, this.transfers, value, actor);
  }
  previewLocationTransfer(id: string, actor: string) {
    return previewLocationTransfer(this.prisma, id, actor);
  }
  consolidate(value: unknown, actor: string) {
    const input = parseConsolidation(value);
    const hash = createHash('sha256')
      .update(JSON.stringify(input))
      .digest('hex');
    return this.prisma.$transaction(
      async (tx) => {
        await assertTransactionPermission(
          tx,
          actor,
          'warehouse.transfers.manage',
        );
        const reservationIds = [
          ...new Set(
            input.moves.flatMap(
              (move) =>
                move.distribution?.reservations.map((r) => r.reservationId) ??
                [],
            ),
          ),
        ];
        if (reservationIds.length)
          await assertTransactionPermission(
            tx,
            actor,
            'warehouse.reservations.manage',
          );
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['warehouse:transfer', actor, input.requestKey])},0))`;
        const previous = await tx.warehouseTransfer.findUnique({
          where: {
            createdByUserId_requestKey: {
              createdByUserId: actor,
              requestKey: input.requestKey,
            },
          },
        });
        if (previous) {
          const snapshot = previous.snapshot as {
            consolidation?: { hash: string; ids: string[] };
          } | null;
          if (snapshot?.consolidation?.hash !== hash)
            throw new ConflictException({
              code: 'WAREHOUSE_TRANSFER_REQUEST_CONFLICT',
              message: 'Ключ уже использован с другими данными.',
            });
          return { ids: snapshot.consolidation.ids };
        }
        const locations = await tx.warehouseStorageLocation.findMany({
          where: {
            id: {
              in: [
                ...new Set(
                  input.moves
                    .map((m) => m.fromLocationId)
                    .concat(input.toLocationId),
                ),
              ].map(BigInt),
            },
          },
          select: { id: true, warehouseId: true },
        });
        if (
          input.moves.some(
            (m) =>
              locations.find((l) => String(l.id) === m.fromLocationId)
                ?.warehouseId !== BigInt(input.fromWarehouseId),
          )
        )
          throw new ForbiddenException(
            'Исходные места должны принадлежать выбранному складу.',
          );
        for (const id of [...new Set(locations.map((l) => l.warehouseId))].sort(
          (a, b) => (a < b ? -1 : a > b ? 1 : 0),
        ))
          await lockWarehouse(
            tx,
            id,
            true,
            id === BigInt(input.fromWarehouseId),
          );
        const locationIds = [
          ...new Set(
            input.moves.map((m) => m.fromLocationId).concat(input.toLocationId),
          ),
        ];
        // Stock writers lock the location before changing a balance or allocation.
        // Include empty source shelves so a new balance cannot slip into the move.
        await tx.$queryRaw`
          SELECT id FROM warehouse_storage_locations
          WHERE (warehouse_id = ${BigInt(input.fromWarehouseId)} AND purpose = 'STANDARD')
             OR id IN (${Prisma.join(locationIds.map(BigInt))})
          ORDER BY id FOR UPDATE
        `;
        await this.stock.lockBalances(tx, input.itemId, locationIds);
        if (
          await tx.warehouseStorageLocation.findFirst({
            where: { id: { in: locationIds.map(BigInt) }, purpose: 'ASSEMBLY' },
            select: { id: true },
          })
        )
          throw new ConflictException(
            'Товар из зоны сборки возвращается на полку через лист сборки.',
          );
        await assertConsolidationContents(tx, input);
        if (reservationIds.length) {
          const reservations = await tx.warehouseReservation.findMany({
            where: {
              id: { in: reservationIds },
              itemId: BigInt(input.itemId),
            },
            select: { id: true, orderId: true, itemId: true },
          });
          // Match the single-transfer reservation lock order across all sources.
          reservations.sort((a, b) => a.orderId.localeCompare(b.orderId));
          for (const { orderId, itemId } of reservations)
            await lockReservation(tx, orderId, itemId);
        }
        const ids: string[] = [];
        for (const [index, move] of input.moves.entries()) {
          const digest = createHash('sha256')
            .update(JSON.stringify([actor, input.requestKey, index]))
            .digest('hex');
          const requestKey =
            index === 0
              ? input.requestKey
              : `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
          const result = await this.transfers.createInTransaction(
            tx,
            { ...move, requestKey },
            actor,
          );
          ids.push(result.id);
        }
        const first = await tx.warehouseTransfer.findUniqueOrThrow({
          where: { id: stockId(ids[0], 'id') },
        });
        await tx.warehouseTransfer.update({
          where: { id: first.id },
          data: {
            snapshot: {
              ...(first.snapshot as Prisma.JsonObject),
              consolidation: { hash, ids },
            },
          },
        });
        return { ids };
      },
      { timeout: 30000 },
    );
  }
}
