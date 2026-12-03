import {
  assertSourceConflictWorkAccess,
  readSourceConflict,
} from './issue-sheets-source-conflict';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { WarehouseReservationManager } from '../reservations/reservation-manager.service';
import { stockError } from '../stock/stock.errors';
import { lockStockBalances } from '../stock/stock-locks';
import { WarehouseStockService } from '../stock/stock.service';
import { stockId } from '../stock/stock.validation';
import { lockWarehouse } from '../storage-structure/storage-structure.policy';
import { sheetConflict, sheetNotFound } from './issue-sheets.model';
import {
  issuedForLine,
  withAssemblyStock,
  runSheetOperation,
} from './issue-sheets-operation';
import {
  lockIssueSheet,
  WarehouseIssueSheetTransactions,
} from './issue-sheets-transaction.service';
import { parseSheetAllocations } from './issue-sheets-operations.validation';
import { sheetRecord } from './issue-sheets.validation';

@Injectable()
export class WarehouseIssueSheetReturnService {
  constructor(
    private readonly transactions: WarehouseIssueSheetTransactions,
    private readonly stock: WarehouseStockService,
    private readonly reservations: WarehouseReservationManager,
  ) {}

  returnToShelf(
    sheetValue: string,
    lineValue: string,
    value: unknown,
    actor: string,
  ) {
    const sheetId = stockId(sheetValue, 'sheetId');
    const lineId = stockId(lineValue, 'lineId');
    const body = sheetRecord(value, [
      'toLocationId',
      'allocations',
      'requestKey',
      'revision',
    ]);
    const to = stockId(body.toLocationId, 'toLocationId');
    const requested = parseSheetAllocations(body.allocations, 'RETURN');

    return runSheetOperation(
      this.transactions,
      actor,
      'RETURN',
      body.requestKey,
      [
        sheetValue,
        lineValue,
        String(to),
        requested.map(({ id, quantity }) => [String(id), quantity.toString()]),
        ...(body.revision === undefined ? [] : [body.revision]),
      ],
      async (tx) => {
        const sheet = await lockIssueSheet(tx, sheetId);
        if (
          body.revision !== undefined &&
          (typeof body.revision !== 'string' ||
            readSourceConflict(sheet)?.revision !== body.revision)
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_REVISION_CHANGED',
            'Пришла новая редакция. Откройте конфликт заново.',
          );
        assertSourceConflictWorkAccess(sheet, actor);
        if (sheet.status !== 'IN_PROGRESS')
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_STATE',
            'Лист не открыт для возврата.',
          );
        const line = await tx.warehouseIssueSheetLine.findFirst({
          where: { id: lineId, issueSheetId: sheetId },
          select: { quantity: true },
        });
        if (!line) sheetNotFound(true);
        const allocations = await tx.warehouseIssueSheetAllocation.findMany({
          where: { lineId, id: { in: requested.map(({ id }) => id) } },
        });
        const byId = new Map(allocations.map((row) => [row.id, row]));
        const parts = requested.map(({ id, quantity }) => {
          const row = byId.get(id);
          if (!row || quantity.gt(row.quantity))
            stockError(
              409,
              'WAREHOUSE_ISSUE_SHEET_RETURN_INSUFFICIENT',
              'Недостаточно товара в закреплении строки.',
              {
                allocationId: String(id),
                available: row?.quantity.toString() ?? '0',
              },
            );
          return { row, quantity };
        });
        const { itemId, assemblyLocationId: from } = parts[0].row;
        if (
          from === to ||
          parts.some(
            ({ row }) =>
              row.itemId !== itemId || row.assemblyLocationId !== from,
          )
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_RETURN_LOCATION_INVALID',
            'Выберите обычную полку склада листа.',
          );
        await lockWarehouse(tx, sheet.warehouseId, true);
        await lockStockBalances(tx, String(itemId), [String(from), String(to)]);
        const source = await tx.warehouseStorageLocation.findUnique({
          where: { id: from },
        });
        const destination = await tx.warehouseStorageLocation.findUnique({
          where: { id: to },
        });
        if (
          source?.purpose !== 'ASSEMBLY' ||
          source.warehouseId !== sheet.warehouseId ||
          destination?.purpose !== 'STANDARD' ||
          destination.warehouseId !== sheet.warehouseId ||
          !destination.isActive
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_RETURN_LOCATION_INVALID',
            'Выберите активную обычную полку склада листа.',
          );

        const reserves = new Map<string, Prisma.Decimal>();
        let free = new Prisma.Decimal(0);
        let reserved = new Prisma.Decimal(0);
        for (const { row, quantity } of parts) {
          if (row.reservationId) {
            reserves.set(
              row.reservationId,
              (reserves.get(row.reservationId) ?? new Prisma.Decimal(0)).plus(
                quantity,
              ),
            );
            reserved = reserved.plus(quantity);
          } else free = free.plus(quantity);
        }
        const context = { tx, actorUserId: actor };
        await withAssemblyStock(tx, async () => {
          for (const [reservationId, quantity] of [...reserves].sort(
            ([a], [b]) => a.localeCompare(b),
          ))
            await this.reservations.move(context, {
              reservationId,
              fromLocationId: String(from),
              toLocationId: String(to),
              quantity,
            });
          if (free.gt(0))
            await this.stock.moveStock(
              context,
              String(itemId),
              String(from),
              String(to),
              free,
            );
        });
        for (const { row, quantity } of parts) {
          const remaining = row.quantity.minus(quantity);
          if (remaining.isZero())
            await tx.warehouseIssueSheetAllocation.delete({
              where: { id: row.id },
            });
          else
            await tx.warehouseIssueSheetAllocation.update({
              where: { id: row.id },
              data: { quantity: remaining },
            });
        }
        const picked =
          (
            await tx.warehouseIssueSheetAllocation.aggregate({
              where: { lineId },
              _sum: { quantity: true },
            })
          )._sum.quantity ?? new Prisma.Decimal(0);
        const result = {
          lineId: String(lineId),
          assemblyLocationId: String(from),
          toLocationId: String(to),
          allocations: parts.map(({ row, quantity }) => ({
            allocationId: String(row.id),
            fromLocationId: String(row.fromLocationId),
            reservationId: row.reservationId,
            quantity: quantity.toString(),
          })),
          reservedQuantity: reserved.toString(),
          freeQuantity: free.toString(),
          pickedQuantity: picked.toString(),
          remainingToPick: line.quantity
            .minus(picked)
            .minus(await issuedForLine(tx, lineId))
            .toString(),
          status: sheet.status,
        };
        await this.transactions.writeAudit(tx, actor, sheetId, null, {
          return: result,
        });
        return result;
      },
    );
  }
}
