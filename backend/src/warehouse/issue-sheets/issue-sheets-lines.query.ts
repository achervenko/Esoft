import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { parseWarehouseId } from '../catalog/catalog.validation';
import { parseLineFilters } from './issue-sheets-filters.validation';
import { lineDto, lineProgressSql } from './issue-sheets.model';
import type { findSheet, ProgressRow } from './issue-sheets-query.service';
import { assertConflictOwner } from './issue-sheets-source-conflict';

const and = (clauses: Prisma.Sql[]) => Prisma.join(clauses, ' AND ');

export async function listIssueSheetLines(
  prisma: PrismaService,
  loadSheet: typeof findSheet,
  sheetValue: string,
  value: unknown,
  actor?: string,
) {
  const sheetId = parseWarehouseId(sheetValue);
  const q = parseLineFilters(value);
  const clauses = [Prisma.sql`p.issue_sheet_id = ${sheetId}`];
  if (q.matchingStatuses)
    clauses.push(
      Prisma.sql`p.matching_status IN (${Prisma.join(q.matchingStatuses)})`,
    );
  if (q.itemId) clauses.push(Prisma.sql`p.item_id = ${q.itemId}`);
  if (q.storageLocationId)
    clauses.push(Prisma.sql`p.storage_location_id = ${q.storageLocationId}`);
  if (q.hasError !== undefined)
    clauses.push(
      Prisma.sql`(NULLIF(BTRIM(p.error), '') IS NOT NULL OR p.matching_status = 'ERROR'
        OR (p.external_order_id IS NOT NULL AND p.order_id IS NULL)) = ${q.hasError}`,
    );
  if (q.rowFrom) clauses.push(Prisma.sql`p.row_number >= ${q.rowFrom}`);
  if (q.rowTo) clauses.push(Prisma.sql`p.row_number <= ${q.rowTo}`);
  if (q.executionState !== 'ALL')
    clauses.push(Prisma.sql`p.source_assembly IS NULL`);
  if (q.executionState === 'NOT_STARTED')
    clauses.push(Prisma.sql`p.issued = 0`);
  if (q.executionState === 'PARTIAL')
    clauses.push(Prisma.sql`p.issued > 0 AND p.issued < p.quantity`);
  if (q.executionState === 'COMPLETED')
    clauses.push(Prisma.sql`p.issued = p.quantity`);
  const order =
    q.sortBy === 'quantity' ? Prisma.sql`p.quantity` : Prisma.sql`p.row_number`;
  const direction = q.sortOrder === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  return prisma.$transaction(
    async (tx) => {
      const sheet = await loadSheet(tx, sheetId);
      if (actor) assertConflictOwner(sheet, actor);
      const where = and(clauses);
      const [rows, count] = await Promise.all([
        tx.$queryRaw<(ProgressRow & { row_number: number })[]>(
          Prisma.sql`SELECT p.id, p.issued, p.quantity, p.row_number FROM (${lineProgressSql}) p WHERE ${where} ORDER BY ${order} ${direction}, p.id ${direction} LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`,
        ),
        tx.$queryRaw<{ total: bigint }[]>(
          Prisma.sql`SELECT COUNT(*) AS total FROM (${lineProgressSql}) p WHERE ${where}`,
        ),
      ]);
      const lines = await tx.warehouseIssueSheetLine.findMany({
        include: {
          order: { select: { number: true } },
          item: { select: { isActive: true, unit: true } },
        },
        where: { id: { in: rows.map((r) => r.id) } },
      });
      const byId = new Map(lines.map((l) => [l.id, l]));
      const allocations = await tx.warehouseIssueSheetAllocation.findMany({
        where: { lineId: { in: rows.map(({ id }) => id) } },
        select: {
          id: true,
          lineId: true,
          fromLocationId: true,
          fromLocation: { select: { name: true } },
          reservationId: true,
          quantity: true,
        },
        orderBy: { id: 'asc' },
      });
      const byLine = new Map<bigint, typeof allocations>();
      for (const row of allocations) {
        const group = byLine.get(row.lineId);
        if (group) group.push(row);
        else byLine.set(row.lineId, [row]);
      }
      return {
        items: rows.map((r) => {
          const { item, ...line } = byId.get(r.id)!;
          const itemIssue =
            item && !item.isActive
              ? ('INACTIVE' as const)
              : item && line.unitSnapshot && item.unit !== line.unitSnapshot
                ? ('UNIT_MISMATCH' as const)
                : null;
          const picked = byLine.get(r.id) ?? [];
          const quantity = picked.reduce(
            (sum, row) => sum.plus(row.quantity),
            new Prisma.Decimal(0),
          );
          return {
            ...lineDto(line, r.issued),
            itemIssue,
            allocations: picked.map((row) => ({
              id: String(row.id),
              fromLocationId: String(row.fromLocationId),
              fromLocationName: row.fromLocation.name,
              reservationId: row.reservationId,
              quantity: row.quantity.toString(),
            })),
            pickedQuantity: quantity.toString(),
            remainingToPick: Prisma.Decimal.max(
              0,
              r.quantity.minus(r.issued).minus(quantity),
            ).toString(),
          };
        }),
        total: Number(count[0].total),
        page: q.page,
        limit: q.limit,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
