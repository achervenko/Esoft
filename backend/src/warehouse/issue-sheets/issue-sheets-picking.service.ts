import { assertNoSourceConflict } from './issue-sheets-source-conflict';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  issuedForLine,
  withAssemblyStock,
  runSheetOperation,
} from './issue-sheets-operation';
import { WarehouseReservationManager } from '../reservations/reservation-manager.service';
import { stockAvailability } from '../stock/stock-availability';
import { stockError } from '../stock/stock.errors';
import { lockStockBalances } from '../stock/stock-locks';
import { WarehouseStockService } from '../stock/stock.service';
import { stockId, stockQuantity } from '../stock/stock.validation';
import { lockWarehouse } from '../storage-structure/storage-structure.policy';
import { sheetConflict, sheetNotFound } from './issue-sheets.model';
import {
  lockIssueSheet,
  WarehouseIssueSheetTransactions,
} from './issue-sheets-transaction.service';
import { sheetRecord } from './issue-sheets.validation';

@Injectable()
export class WarehouseIssueSheetPickingService {
  constructor(
    private readonly transactions: WarehouseIssueSheetTransactions,
    private readonly stock: WarehouseStockService,
    private readonly reservations: WarehouseReservationManager,
  ) {}

  pick(sheetValue: string, lineValue: string, value: unknown, actor: string) {
    const sheetId = stockId(sheetValue, 'sheetId');
    const lineId = stockId(lineValue, 'lineId');
    const body = sheetRecord(value, [
      'itemId',
      'fromLocationId',
      'quantity',
      'requestKey',
    ]);
    const from = stockId(body.fromLocationId, 'fromLocationId');
    const expectedItemId = stockId(body.itemId, 'itemId');
    const quantity = stockQuantity(body.quantity);
    return runSheetOperation(
      this.transactions,
      actor,
      'PICK',
      body.requestKey,
      [
        sheetValue,
        lineValue,
        String(from),
        quantity.toString(),
        String(expectedItemId),
      ],
      async (tx) => {
        const sheet = await lockIssueSheet(tx, sheetId);
        assertNoSourceConflict(sheet);
        if (!['DRAFT', 'READY', 'IN_PROGRESS'].includes(sheet.status))
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_STATE',
            'Лист не открыт для отбора.',
          );
        const line = await tx.warehouseIssueSheetLine.findFirst({
          where: { id: lineId, issueSheetId: sheetId },
        });
        if (!line) sheetNotFound(true);
        if (
          line.sourceAssembly !== null ||
          !line.itemId ||
          line.matchingStatus !== 'MATCHED' ||
          line.error?.trim() ||
          (line.externalOrderId && !line.orderId)
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_NOT_READY',
            'Строка не готова к отбору.',
          );
        if (line.itemId !== expectedItemId)
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_ITEM_CHANGED',
            'Номенклатура строки изменилась. Выберите полку и количество заново.',
          );

        const picked =
          (
            await tx.warehouseIssueSheetAllocation.aggregate({
              where: { lineId },
              _sum: { quantity: true },
            })
          )._sum.quantity ?? new Prisma.Decimal(0);
        const after = picked.plus(quantity);
        const remaining = line.quantity.minus(await issuedForLine(tx, lineId));
        if (after.gt(remaining))
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_OVERPICKED',
            'Количество превышает остаток потребности.',
          );

        await lockWarehouse(tx, sheet.warehouseId, true);
        const assembly = await tx.warehouseStorageLocation.findFirst({
          where: {
            warehouseId: sheet.warehouseId,
            purpose: 'ASSEMBLY',
            isActive: true,
          },
          select: { id: true },
        });
        if (!assembly || assembly.id === from)
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_ASSEMBLY_UNAVAILABLE',
            'Укажите полку и проверьте место сборки склада.',
          );
        const locked = await lockStockBalances(tx, String(line.itemId), [
          String(from),
          String(assembly.id),
        ]);
        const balance = locked.balances.get(from);
        if (balance && !balance.item.isActive)
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_ITEM_UNAVAILABLE',
            'Выберите действующую номенклатуру.',
          );
        if (
          balance &&
          line.unitSnapshot &&
          balance.item.unit !== line.unitSnapshot
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_UNIT_MISMATCH',
            'Единица измерения не совпадает с номенклатурой.',
          );
        const source = await tx.warehouseStorageLocation.findUnique({
          where: { id: from },
        });
        const destination = await tx.warehouseStorageLocation.findUnique({
          where: { id: assembly.id },
        });
        if (
          !balance?.item.isActive ||
          !source?.isActive ||
          source.warehouseId !== sheet.warehouseId ||
          source.purpose !== 'STANDARD' ||
          !destination?.isActive ||
          destination.warehouseId !== sheet.warehouseId ||
          destination.purpose !== 'ASSEMBLY'
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_PICK_LOCATION_INVALID',
            'Товар или место хранения недоступны для отбора.',
          );

        const allocation = line.orderId
          ? await tx.warehouseReservationAllocation.findFirst({
              where: {
                locationId: from,
                reservation: { itemId: line.itemId, orderId: line.orderId },
              },
              select: { quantity: true, reservationId: true },
            })
          : null;
        const available = await stockAvailability(
          tx,
          line.itemId,
          from,
          balance,
        );
        const reserved = Prisma.Decimal.min(
          quantity,
          allocation?.quantity ?? 0,
        );
        const free = quantity.minus(reserved);
        if (free.gt(available.free))
          stockError(
            409,
            'WAREHOUSE_ISSUE_SHEET_PICK_INSUFFICIENT',
            'Недостаточно товара для отбора.',
            {
              reserved: allocation?.quantity.toString() ?? '0',
              free: available.free.toString(),
            },
          );

        await withAssemblyStock(tx, async () => {
          const context = { tx, actorUserId: actor };
          if (allocation && reserved.gt(0))
            await this.reservations.move(context, {
              reservationId: allocation.reservationId,
              fromLocationId: String(from),
              toLocationId: String(assembly.id),
              quantity: reserved,
            });
          if (free.gt(0))
            await this.stock.moveStock(
              context,
              String(line.itemId),
              String(from),
              String(assembly.id),
              free,
            );
        });
        const common = {
          lineId,
          itemId: line.itemId,
          fromLocationId: from,
          assemblyLocationId: assembly.id,
        };
        const allocationIds: string[] = [];
        for (const part of [
          {
            reservationId: allocation?.reservationId ?? null,
            quantity: reserved,
          },
          { reservationId: null, quantity: free },
        ]) {
          if (part.quantity.isZero()) continue;
          const row = await tx.warehouseIssueSheetAllocation.create({
            data: { ...common, ...part },
          });
          allocationIds.push(String(row.id));
        }
        const result = {
          lineId: String(lineId),
          fromLocationId: String(from),
          assemblyLocationId: String(assembly.id),
          allocationIds,
          reservedQuantity: reserved.toString(),
          freeQuantity: free.toString(),
          pickedQuantity: after.toString(),
          remainingToPick: remaining.minus(after).toString(),
          status: 'IN_PROGRESS',
        };
        if (sheet.status !== 'IN_PROGRESS')
          await tx.warehouseIssueSheet.update({
            where: { id: sheetId },
            data: { status: result.status },
          });
        await this.transactions.writeAudit(tx, actor, sheetId, null, {
          pick: result,
        });
        return result;
      },
    );
  }
}
