import { WarehouseNotificationsService } from '../warehouse-notifications.service';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLogService } from '../../audit/audit-log.service';
import { stockId } from '../stock/stock.validation';
import {
  lockReceipt,
  placedQuantity,
  receiptActor,
  receiptAudit,
  receiptConflict,
  receiptProgress,
} from './receipts.policy';
import { invalid, record } from './receipts.validation';
import {
  assertInvoiceReceiptAvailable,
  importedInvoiceId,
  lockInvoiceBeforeReceipt,
  readPlacementOrders,
} from './receipt-invoice-policy';
@Injectable()
export class WarehouseReceiptReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly notifications: WarehouseNotificationsService,
  ) {}
  reconcile(receiptValue: string, value: unknown, actor: string) {
    const b = record(value, ['manualReceiptId', 'lines']);
    const manualId = stockId(b.manualReceiptId, 'manualReceiptId'),
      targetId = stockId(receiptValue, 'receiptId');
    if (!Array.isArray(b.lines) || !b.lines.length || b.lines.length > 100)
      invalid('Укажите соответствие строк.');
    const pairs = b.lines.map((v) => {
      const l = record(v, ['manualLineId', 'receiptLineId']);
      return {
        manualLineId: stockId(l.manualLineId, 'manualLineId'),
        receiptLineId: stockId(l.receiptLineId, 'receiptLineId'),
      };
    });
    if (new Set(pairs.map((p) => String(p.manualLineId))).size !== pairs.length)
      invalid('Ручная строка указана повторно.');
    return this.prisma.$transaction(
      async (tx) => {
        await receiptActor(tx, actor, 'warehouse.receipts.map');
        const operationId = await lockInvoiceBeforeReceipt(tx, targetId);
        for (const id of [manualId, targetId].sort((a, b) => (a < b ? -1 : 1)))
          await lockReceipt(tx, String(id));
        const target = await tx.warehouseReceipt.findUniqueOrThrow({
            where: { id: targetId },
            include: { lines: true },
          }),
          manual = await tx.warehouseReceipt.findUniqueOrThrow({
            where: { id: manualId },
            include: { lines: true },
          });
        if (
          target.source !== 'ONE_C' ||
          manual.source !== 'MANUAL' ||
          manual.status !== 'PLACED' ||
          target.status === 'CANCELLED' ||
          target.conflict ||
          manual.warehouseId === null ||
          manual.warehouseId !== target.warehouseId
        )
          receiptConflict(
            'WAREHOUSE_RECEIPT_RECONCILIATION_INVALID',
            'Нужен полностью размещённый ручной приход на том же складе и действующий документ 1С без конфликта.',
          );
        await assertInvoiceReceiptAvailable(tx, target, operationId);
        if (pairs.length !== manual.lines.length)
          invalid('Нужно сопоставить все строки ручного прихода.');
        const orderLines = importedInvoiceId(target)
          ? target.lines.filter((line) => line.orderSnapshot !== null)
          : [];
        const orders = new Map(
          (await readPlacementOrders(tx, target, orderLines)).map(
            ({ lineId, orderId }) => [lineId, orderId],
          ),
        );
        for (const pair of pairs) {
          const from = manual.lines.find((l) => l.id === pair.manualLineId),
            to = target.lines.find((l) => l.id === pair.receiptLineId);
          if (
            !from ||
            !to ||
            !to.itemId ||
            from.itemId !== to.itemId ||
            from.unitSnapshot !== to.unitSnapshot ||
            to.sourceType !== 'GOODS'
          )
            receiptConflict(
              'WAREHOUSE_RECEIPT_RECONCILIATION_INVALID',
              'Не совпадают товары или единицы строк.',
            );
          if (from.reconciledToLineId) {
            if (from.reconciledToLineId === to.id) continue;
            receiptConflict(
              'WAREHOUSE_RECEIPT_ALREADY_RECONCILED',
              'Строка уже связана с другим приходом.',
            );
          }
          if (orders.has(to.id)) {
            const orderId = orders.get(to.id);
            const placements = await tx.warehouseReceiptPlacement.findMany({
              where: { receiptLineId: from.id },
              select: { quantity: true, reservationSnapshot: true },
            });
            if (
              !orderId ||
              !placements.length ||
              placements.some(
                ({ quantity, reservationSnapshot: snapshot }) =>
                  !snapshot ||
                  typeof snapshot !== 'object' ||
                  Array.isArray(snapshot) ||
                  snapshot.orderId !== orderId ||
                  typeof snapshot.reservationId !== 'string' ||
                  snapshot.receivedQuantity !== quantity.toString(),
              )
            )
              receiptConflict(
                'WAREHOUSE_RECEIPT_RECONCILIATION_INVALID',
                'Ручное размещение должно подтверждать резервирование всего количества строки под тот же заказ.',
              );
          }
          const placed = await placedQuantity(tx, to.id),
            manualPlaced = await placedQuantity(tx, from.id);
          if (placed.plus(manualPlaced).gt(to.quantity))
            receiptConflict(
              'WAREHOUSE_RECEIPT_OVERPLACEMENT',
              'Связь превышает количество документа 1С.',
            );
          await tx.warehouseReceiptLine.update({
            where: { id: from.id },
            data: { reconciledToLineId: to.id },
          });
        }
        await receiptProgress(tx, targetId);
        await this.notifications.receipt(tx, targetId);
        await receiptAudit(
          this.audit,
          tx,
          actor,
          targetId,
          'Связан ручной приход',
          {
            manualReceiptId: String(manualId),
            lines: pairs.map((p) => ({
              manualLineId: String(p.manualLineId),
              receiptLineId: String(p.receiptLineId),
            })),
          },
        );
        return {
          receiptId: String(targetId),
          manualReceiptId: String(manualId),
        };
      },
      { timeout: 15000 },
    );
  }
}
