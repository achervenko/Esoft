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
import {
  assemblyId,
  recoverLegacySourceMatches,
} from './issue-sheets-source-matches';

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
  await recoverLegacySourceMatches(tx, sheet, sourceSystem, current);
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
      [],
      current,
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
  const workKey = (
    row: Pick<
      (typeof groups)[number]['row'],
      | 'itemId'
      | 'externalItemId'
      | 'sourceArticle'
      | 'sourceName'
      | 'unitSnapshot'
      | 'orderId'
      | 'externalOrderId'
    > & { quantity: string | Prisma.Decimal },
  ) => [
    row.itemId?.toString(),
    row.externalItemId,
    row.sourceArticle,
    row.sourceName,
    row.unitSnapshot,
    row.orderId,
    row.externalOrderId,
    row.quantity.toString(),
  ];
  const groupKey = (
    row: Parameters<typeof workKey>[0] & { sourceAssembly?: unknown },
    components: Parameters<typeof workKey>[0][],
  ) =>
    JSON.stringify([
      workKey(row),
      assemblyId(row),
      components.map((component) => JSON.stringify(workKey(component))).sort(),
    ]);
  const children = new Map<bigint, typeof current>();
  for (const row of current) {
    if (row.kitLineId === null) continue;
    const siblings = children.get(row.kitLineId) ?? [];
    siblings.push(row);
    children.set(row.kitLineId, siblings);
  }
  const parents = current.filter((row) => row.kitLineId === null);
  const key = (row: Parameters<typeof workKey>[0]) =>
    JSON.stringify(workKey(row));
  const moved = new Set<bigint>();
  const nextWork = groups.flatMap(({ row, components }) =>
    components.length ? components : [row],
  );
  for (const { row, components, previousRows } of groups) {
    const parentId = previousRows.get(row.rowNumber);
    if (parentId === undefined) continue;
    for (const component of components) {
      const componentKey = key(component);
      const old = current.filter((entry) => key(entry) === componentKey);
      if (
        old.length !== 1 ||
        old[0].kitLineId !== null ||
        old[0].sourceAssembly !== null ||
        !old[0].itemId ||
        nextWork.filter((entry) => key(entry) === componentKey).length !== 1
      )
        continue;
      moved.add(old[0].id);
      children.set(parentId, [...(children.get(parentId) ?? []), old[0]]);
    }
  }
  const from = parents
    .filter((row) => !moved.has(row.id))
    .map((row) => groupKey(row, children.get(row.id) ?? []))
    .sort();
  const to = groups
    .map(({ row, components }) => groupKey(row, components))
    .sort();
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
