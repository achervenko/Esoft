import { createHash } from 'node:crypto';
import type { Prisma, WarehouseIssueSheet } from '@prisma/client';
import { lineDto, lineProgressSql, sheetDto } from './issue-sheets.model';

export async function readIssueSheetTotals(
  tx: Prisma.TransactionClient,
  sheet: WarehouseIssueSheet,
) {
  const rows = await tx.$queryRaw<{ id: bigint; issued: Prisma.Decimal }[]>`
    SELECT p.id, p.issued FROM (${lineProgressSql}) p
    WHERE p.issue_sheet_id = ${sheet.id} ORDER BY p.row_number, p.id
  `;
  const byId = new Map(
    (
      await tx.warehouseIssueSheetLine.findMany({
        where: { issueSheetId: sheet.id },
        include: {
          assemblyAllocations: {
            select: {
              id: true,
              itemId: true,
              reservationId: true,
              fromLocationId: true,
              assemblyLocationId: true,
              quantity: true,
            },
            orderBy: { id: 'asc' },
          },
        },
      })
    ).map((row) => [row.id, row]),
  );
  const lines = rows.map(({ id, issued }) => {
    const { assemblyAllocations, ...line } = byId.get(id)!;
    return {
      ...lineDto(line, issued),
      pickedQuantity: assemblyAllocations
        .reduce(
          (sum, allocation) => sum.plus(allocation.quantity),
          line.quantity.mul(0),
        )
        .toString(),
    };
  });
  const version = createHash('sha256')
    .update(
      JSON.stringify([
        String(sheet.id),
        String(sheet.warehouseId),
        sheet.status,
        sheet.sourceHash,
        lines,
        rows.map(({ id }) =>
          byId
            .get(id)!
            .assemblyAllocations.map((allocation) => [
              String(allocation.id),
              String(allocation.itemId),
              allocation.reservationId,
              String(allocation.fromLocationId),
              String(allocation.assemblyLocationId),
              allocation.quantity.toString(),
            ]),
        ),
      ]),
    )
    .digest('hex');
  return { sheet: sheetDto(sheet), lines, version };
}
