import {
  assertSourceConflictWorkAccess,
  assertNoSourceConflict,
} from './issue-sheets-source-conflict';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { stockError } from '../stock/stock.errors';
import { stockId } from '../stock/stock.validation';
import { sheetConflict, sheetNotFound } from './issue-sheets.model';
import { issuedForLine, runSheetOperation } from './issue-sheets-operation';
import {
  lockIssueSheet,
  WarehouseIssueSheetTransactions,
} from './issue-sheets-transaction.service';
import { parseSheetAllocations } from './issue-sheets-operations.validation';
import { sheetRecord } from './issue-sheets.validation';

@Injectable()
export class WarehouseIssueSheetCreditService {
  constructor(private readonly transactions: WarehouseIssueSheetTransactions) {}

  credit(sheetValue: string, lineValue: string, value: unknown, actor: string) {
    const sourceId = stockId(sheetValue, 'sheetId');
    const sourceLineId = stockId(lineValue, 'lineId');
    const body = sheetRecord(value, [
      'targetSheetId',
      'targetLineId',
      'allocations',
      'requestKey',
    ]);
    const targetId = stockId(body.targetSheetId, 'targetSheetId');
    const targetLineId = stockId(body.targetLineId, 'targetLineId');
    const requested = parseSheetAllocations(body.allocations, 'CREDIT');
    if (sourceId === targetId)
      sheetConflict(
        'WAREHOUSE_ISSUE_SHEET_CREDIT_SAME_SHEET',
        'Выберите другой лист.',
      );

    return runSheetOperation(
      this.transactions,
      actor,
      'CREDIT',
      body.requestKey,
      [
        String(sourceId),
        String(sourceLineId),
        String(targetId),
        String(targetLineId),
        requested.map(({ id, quantity }) => [String(id), quantity.toString()]),
      ],
      async (tx) => {
        const first = await lockIssueSheet(
          tx,
          sourceId < targetId ? sourceId : targetId,
        );
        const second = await lockIssueSheet(
          tx,
          sourceId < targetId ? targetId : sourceId,
        );
        const [source, target] =
          first.id === sourceId ? [first, second] : [second, first];
        assertSourceConflictWorkAccess(source, actor);
        assertNoSourceConflict(target);
        if (
          source.status !== 'IN_PROGRESS' ||
          !['READY', 'IN_PROGRESS'].includes(target.status)
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_CREDIT_STATE',
            'Листы недоступны для зачёта.',
          );
        if (source.warehouseId !== target.warehouseId)
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_CREDIT_WAREHOUSE',
            'Оба листа должны относиться к одному складу.',
          );
        const sourceLine = await tx.warehouseIssueSheetLine.findFirst({
          where: { id: sourceLineId, issueSheetId: sourceId },
        });
        const targetLine = await tx.warehouseIssueSheetLine.findFirst({
          where: { id: targetLineId, issueSheetId: targetId },
        });
        if (!sourceLine || !targetLine) sheetNotFound(true);
        if (!sourceLine.orderId || sourceLine.orderId !== targetLine.orderId)
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_CREDIT_ORDER',
            'Обе строки должны относиться к одному заказу.',
          );
        if (
          targetLine.sourceAssembly !== null ||
          !targetLine.itemId ||
          targetLine.matchingStatus !== 'MATCHED' ||
          targetLine.error?.trim()
        )
          sheetConflict(
            'WAREHOUSE_ISSUE_SHEET_NOT_READY',
            'Целевая строка не готова к отбору.',
          );

        const allocations = await tx.warehouseIssueSheetAllocation.findMany({
          where: {
            lineId: sourceLineId,
            id: { in: requested.map(({ id }) => id) },
          },
        });
        const byId = new Map(allocations.map((row) => [row.id, row]));
        const parts = requested.map(({ id, quantity }) => {
          const row = byId.get(id);
          if (!row || quantity.gt(row.quantity))
            stockError(
              409,
              'WAREHOUSE_ISSUE_SHEET_CREDIT_INSUFFICIENT',
              'Недостаточно товара в закреплении строки.',
              {
                allocationId: String(id),
                available: row?.quantity.toString() ?? '0',
              },
            );
          if (row.itemId !== targetLine.itemId)
            sheetConflict(
              'WAREHOUSE_ISSUE_SHEET_CREDIT_ITEM',
              'Товар из закрепления не совпадает с целевой строкой.',
            );
          return { row, quantity };
        });
        const totals = await tx.warehouseIssueSheetAllocation.groupBy({
          by: ['lineId'],
          where: { lineId: { in: [sourceLineId, targetLineId] } },
          _sum: { quantity: true },
        });
        const byLine = new Map(
          totals.map(({ lineId, _sum }) => [lineId, _sum.quantity]),
        );
        const sourcePicked = byLine.get(sourceLineId) ?? new Prisma.Decimal(0);
        const targetPicked = byLine.get(targetLineId) ?? new Prisma.Decimal(0);
        const total = requested.reduce(
          (sum, part) => sum.plus(part.quantity),
          new Prisma.Decimal(0),
        );
        const available = targetLine.quantity
          .minus(targetPicked)
          .minus(await issuedForLine(tx, targetLineId));
        if (total.gt(available))
          stockError(
            409,
            'WAREHOUSE_ISSUE_SHEET_CREDIT_OVERPICKED',
            'Количество превышает потребность целевой строки.',
            { available: available.toString() },
          );

        let reserved = new Prisma.Decimal(0);
        const transferred: {
          sourceAllocationId: string;
          targetAllocationId: string;
          quantity: string;
        }[] = [];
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
          const next = await tx.warehouseIssueSheetAllocation.create({
            data: {
              lineId: targetLineId,
              itemId: row.itemId,
              fromLocationId: row.fromLocationId,
              assemblyLocationId: row.assemblyLocationId,
              reservationId: row.reservationId,
              quantity,
            },
            select: { id: true },
          });
          if (row.reservationId) reserved = reserved.plus(quantity);
          transferred.push({
            sourceAllocationId: String(row.id),
            targetAllocationId: String(next.id),
            quantity: quantity.toString(),
          });
        }
        if (target.status === 'READY')
          await tx.warehouseIssueSheet.update({
            where: { id: targetId },
            data: { status: 'IN_PROGRESS' },
          });
        const progress = async (
          line: typeof sourceLine,
          picked: Prisma.Decimal,
        ) => ({
          sheetId: String(line.issueSheetId),
          lineId: String(line.id),
          status: 'IN_PROGRESS',
          pickedQuantity: picked.toString(),
          remainingToPick: Prisma.Decimal.max(
            0,
            line.quantity.minus(picked).minus(await issuedForLine(tx, line.id)),
          ).toString(),
        });
        const result = {
          source: await progress(sourceLine, sourcePicked.minus(total)),
          target: await progress(targetLine, targetPicked.plus(total)),
          reservedQuantity: reserved.toString(),
          freeQuantity: total.minus(reserved).toString(),
          allocations: transferred,
        };
        await this.transactions.writeAudit(tx, actor, sourceId, null, {
          credit: result,
        });
        await this.transactions.writeAudit(tx, actor, targetId, null, {
          credit: result,
        });
        return result;
      },
    );
  }
}
