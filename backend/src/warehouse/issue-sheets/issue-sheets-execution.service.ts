import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditLogService } from '../../audit/audit-log.service';
import { recordIssue } from '../issues/issues-record';
import type { IssuePlan } from '../issues/issues-plan.service';
import { consumeReservation } from '../reservations/reservation-consume';
import { WarehouseStockService } from '../stock/stock.service';
import { locationWithWarehouseSelect } from '../storage-structure/storage-structure.dto';
import { lockWarehouse } from '../storage-structure/storage-structure.policy';
import { sheetConflict } from './issue-sheets.model';
import { withAssemblyStock } from './issue-sheets-operation';

@Injectable()
export class WarehouseIssueSheetExecutionService {
  constructor(
    private readonly audit: AuditLogService,
    private readonly stock: WarehouseStockService,
  ) {}

  async issuePickedStock(
    tx: Prisma.TransactionClient,
    sheet: { id: bigint; warehouseId: bigint },
    actor: string,
  ) {
    const allocations = await tx.warehouseIssueSheetAllocation.findMany({
      where: { line: { issueSheetId: sheet.id } },
      include: {
        line: { select: { itemId: true, orderId: true } },
        reservation: { select: { itemId: true, orderId: true } },
      },
      orderBy: [
        { itemId: 'asc' },
        { assemblyLocationId: 'asc' },
        { id: 'asc' },
      ],
    });
    if (!allocations.length) return;
    await lockWarehouse(tx, sheet.warehouseId);
    const locationsByItem = new Map<bigint, Set<string>>();
    const allocationsByLine = new Map<bigint, typeof allocations>();
    for (const row of allocations) {
      const locations = locationsByItem.get(row.itemId) ?? new Set<string>();
      locations.add(String(row.assemblyLocationId));
      locationsByItem.set(row.itemId, locations);
      const lineAllocations = allocationsByLine.get(row.lineId) ?? [];
      lineAllocations.push(row);
      allocationsByLine.set(row.lineId, lineAllocations);
    }
    for (const [itemId, locations] of locationsByItem)
      await this.stock.lockBalances(tx, String(itemId), [...locations]);

    const context = { tx, actorUserId: actor };
    await withAssemblyStock(tx, async () => {
      for (const [lineId, rows] of allocationsByLine) {
        const itemId = rows[0].itemId;
        const positions = new Map<bigint, IssuePlan['positions'][number]>();
        for (const row of rows) {
          const locationId = row.assemblyLocationId;
          if (
            row.line.itemId !== itemId ||
            row.itemId !== itemId ||
            (row.reservationId &&
              (row.reservation?.itemId !== itemId ||
                row.reservation.orderId !== row.line.orderId))
          )
            sheetConflict(
              'WAREHOUSE_ISSUE_SHEET_ISSUE_MISMATCH',
              'Закрепление не соответствует строке листа.',
            );

          const balance = await tx.warehouseBalance.findUnique({
            where: {
              itemId_storageLocationId: {
                itemId,
                storageLocationId: locationId,
              },
            },
            include: {
              item: true,
              storageLocation: {
                select: { ...locationWithWarehouseSelect, purpose: true },
              },
            },
          });
          if (
            !balance ||
            balance.storageLocation.purpose !== 'ASSEMBLY' ||
            balance.storageLocation.warehouseId !== sheet.warehouseId
          )
            sheetConflict(
              'WAREHOUSE_ISSUE_SHEET_ISSUE_MISMATCH',
              'Остаток на месте сборки не соответствует листу.',
            );

          if (row.reservationId)
            await consumeReservation(this.audit, this.stock, context, {
              reservationId: row.reservationId,
              locationId: String(locationId),
              quantity: row.quantity,
            });
          else
            await this.stock.issueStock(
              context,
              String(itemId),
              String(locationId),
              row.quantity,
            );

          positions.set(balance.id, {
            balance,
            quantity: row.quantity.plus(
              positions.get(balance.id)?.quantity ?? 0,
            ),
          });
        }

        await recordIssue(
          tx,
          this.audit,
          actor,
          {
            warehouseId: sheet.warehouseId,
            itemId,
            positions: [...positions.values()],
          },
          lineId,
          null,
        );
      }
    });
    await tx.warehouseIssueSheetAllocation.deleteMany({
      where: { line: { issueSheetId: sheet.id } },
    });
  }
}
