import { HttpException } from '@nestjs/common';
import { Prisma, type WarehouseIssueSheet } from '@prisma/client';
import {
  planStartedRevision,
  writeStartedRevision,
} from './issue-sheets-revision-plan';
import { sheetDto } from './issue-sheets.model';
import type { WarehouseIssueSheetTransactions } from './issue-sheets-transaction.service';
import type { OneCIssueSheetMappingService } from './one-c-issue-sheet-mapping.service';
import type { parseOneCIssueSheetDocument } from './one-c-issue-sheets';

export async function applyStartedRevision(
  tx: Prisma.TransactionClient,
  transactions: WarehouseIssueSheetTransactions,
  mapping: OneCIssueSheetMappingService,
  sheet: WarehouseIssueSheet,
  revision: string,
  document: ReturnType<typeof parseOneCIssueSheetDocument>,
  sourceSystem: string,
  actor: string,
) {
  const current = await tx.warehouseIssueSheetLine.findMany({
    where: { issueSheetId: sheet.id },
    include: { assemblyAllocations: { select: { quantity: true } } },
    orderBy: { rowNumber: 'asc' },
  });
  let warehouseId: bigint;
  let groups: Awaited<ReturnType<OneCIssueSheetMappingService['resolveLines']>>;
  try {
    warehouseId = await mapping.resolveWarehouse(
      tx,
      sourceSystem,
      document.lines[0].warehouseId,
    );
    groups = await mapping.resolveLines(
      tx,
      sourceSystem,
      warehouseId,
      document.lines,
    );
  } catch (error) {
    if (!(error instanceof HttpException) || error.getStatus() !== 409)
      throw error;
    return { blockers: [], mappingError: true };
  }
  const { retained, blockers } = planStartedRevision(
    current,
    warehouseId === sheet.warehouseId ? groups : [],
  );
  if (blockers.length) return { blockers };
  const previousWork = current.filter((row) => row.sourceAssembly === null);
  const nextWork = groups.flatMap(({ row, components }) =>
    components.length ? components : [row],
  );
  const workKey = (
    row: Pick<
      (typeof nextWork)[number],
      | 'itemId'
      | 'sourceArticle'
      | 'sourceName'
      | 'unitSnapshot'
      | 'orderId'
      | 'externalOrderId'
    > & { quantity: string | Prisma.Decimal },
  ) =>
    JSON.stringify([
      row.itemId?.toString(),
      row.sourceArticle,
      row.sourceName,
      row.unitSnapshot,
      row.orderId,
      row.externalOrderId,
      row.quantity.toString(),
    ]);
  const from = previousWork.map(workKey).sort();
  const to = nextWork.map(workKey).sort();
  const changes: string[] = [];
  if (sheet.name !== document.number)
    changes.push(`номер ${sheet.name} → ${document.number}`);
  if (sheet.sourceDate && sheet.sourceDate !== document.date)
    changes.push(`дата ${sheet.sourceDate} → ${document.date}`);
  if (JSON.stringify(from) !== JSON.stringify(to))
    changes.push('позиции или количества');
  await writeStartedRevision(tx, sheet.id, current, groups, retained);
  const updated = await tx.warehouseIssueSheet.update({
    where: { id: sheet.id },
    data: {
      warehouseId,
      name: document.number,
      sourceHash: revision,
      sourceConflict: Prisma.DbNull,
      ignoredSourceHash: null,
      sourceDate: document.date,
      sourceWarning: changes.length
        ? `1С обновила лист сборки: ${changes.join(', ')}.`
        : null,
    },
  });
  const result = sheetDto(updated);
  await transactions.writeAudit(tx, actor, sheet.id, sheetDto(sheet), result);
  return { sheet: result };
}
